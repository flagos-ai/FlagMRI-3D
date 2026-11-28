import io
from typing import List, Optional
import numpy as np
import pydicom
import trimesh
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from scipy.ndimage import gaussian_filter, binary_fill_holes, binary_erosion, zoom
from skimage import measure

from ai_segmenter import segmenter

app = FastAPI(title="FlagMRI-3D MONAI Reconstruction Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

ANATOMY_COLORS = {
    "cerebral_cortex": [218, 150, 145, 255],      # Soft Coral
    "white_matter": [235, 230, 220, 255],         # Warm Ivory
    "cerebellum": [129, 199, 132, 255],           # Mint Green
    "brainstem": [255, 183, 77, 255],             # Amber
    "ventricles": [79, 195, 247, 255],            # Cyan Blue
    "hippocampus_amygdala": [186, 104, 200, 255], # Violet
    "deep_gray_matter": [255, 138, 101, 255],     # Terracotta
}


def compute_slice_position(ds) -> float:
    ipp = getattr(ds, "ImagePositionPatient", None)
    iop = getattr(ds, "ImageOrientationPatient", None)
    if ipp is not None and len(ipp) >= 3:
        ipp = [float(x) for x in ipp]
        if iop is not None and len(iop) >= 6:
            iop = [float(x) for x in iop]
            nx = iop[1] * iop[5] - iop[2] * iop[4]
            ny = iop[2] * iop[3] - iop[0] * iop[5]
            nz = iop[0] * iop[4] - iop[1] * iop[3]
            return ipp[0] * nx + ipp[1] * ny + ipp[2] * nz
        return ipp[2]
    return float(getattr(ds, "InstanceNumber", 0))


def build_mesh(
    scalar_vol: np.ndarray,
    level: float,
    spacing: tuple,
    color_rgba: list,
    sigma: float = 0.5,
    smooth_iters: int = 2,
    keep_top_n: int = 1,
) -> Optional[trimesh.Trimesh]:
    smooth_vol = gaussian_filter(scalar_vol.astype(np.float32), sigma=sigma)
    vmin, vmax = float(smooth_vol.min()), float(smooth_vol.max())
    if vmax - vmin < 1e-5:
        return None

    safe_level = level if vmin < level < vmax else (vmin + vmax) * 0.5
    try:
        verts, faces, _, _ = measure.marching_cubes(
            smooth_vol, level=safe_level, spacing=spacing
        )
    except Exception:
        return None

    if len(verts) == 0 or len(faces) == 0:
        return None

    verts_three = np.column_stack([verts[:, 2], verts[:, 0], verts[:, 1]])
    mesh = trimesh.Trimesh(vertices=verts_three, faces=faces, process=True)

    components = mesh.split(only_watertight=False)
    if components:
        components.sort(key=lambda m: len(m.faces), reverse=True)
        mesh = trimesh.util.concatenate(components[:keep_top_n])

    if smooth_iters > 0 and len(mesh.faces) > 0:
        trimesh.smoothing.filter_humphrey(mesh, alpha=0.1, beta=0.5, iterations=smooth_iters)

    mesh.visual.face_colors = color_rgba
    return mesh


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "FlagMRI-3D Backend",
        "ai_engine": "MONAI UNesT Whole-Brain 3D (133 Regions)",
        "device": str(segmenter.device),
        "weights_loaded": segmenter.weights_loaded,
    }


@app.post("/reconstruct-3d")
async def reconstruct_3d(files: List[UploadFile] = File(...)):
    if not files:
        raise HTTPException(status_code=400, detail="No DICOM files uploaded.")

    slices = []
    for f in files:
        try:
            raw = await f.read()
            ds = pydicom.dcmread(io.BytesIO(raw))
            if hasattr(ds, "pixel_array"):
                slices.append((compute_slice_position(ds), ds))
        except Exception:
            continue

    if len(slices) < 10:
        raise HTTPException(status_code=400, detail="Need at least 10 valid DICOM slices for 3D reconstruction.")

    slices.sort(key=lambda item: item[0])
    positions = [item[0] for item in slices]
    datasets = [item[1] for item in slices]

    first_ds = datasets[0]
    px_spacing = getattr(first_ds, "PixelSpacing", [1.0, 1.0])
    sy, sx = float(px_spacing[0]), float(px_spacing[1])
    diffs = [abs(positions[i] - positions[i - 1]) for i in range(1, len(positions))]
    sz = float(np.median(diffs)) if diffs else float(getattr(first_ds, "SliceThickness", 1.0))

    vol = np.stack([ds.pixel_array.astype(np.float32) for ds in datasets], axis=0)
    p1, p99 = np.percentile(vol, [1, 99])
    vol = np.clip((vol - p1) / max(1e-5, p99 - p1), 0.0, 1.0)

    # Downsample large volumes (max dim 128) for fast AI inference + fast Marching Cubes
    max_dim = max(vol.shape)
    if max_dim > 128:
        factor = 128.0 / max_dim
        vol = zoom(vol, zoom=factor, order=1)
        sz, sy, sx = sz / factor, sy / factor, sx / factor

    spacing = (sz, sy, sx)
    layers = {}

    # 1. Context Layer: Head / Skin Surface
    head_mesh = build_mesh(
        vol, level=0.14, spacing=spacing, color_rgba=[225, 195, 175, 255], sigma=0.5, smooth_iters=2
    )
    if head_mesh is None:
        raise HTTPException(status_code=500, detail="Failed to reconstruct head surface.")
    layers["head_skin"] = head_mesh

    # 2. MONAI 3D Whole-Brain Parcellation (7 Color-Coded Anatomical Regions)
    ai_masks = segmenter.predict(vol)
    for name, mask in ai_masks.items():
        mesh = build_mesh(
            mask,
            level=0.45,
            spacing=spacing,
            color_rgba=ANATOMY_COLORS.get(name, [218, 150, 145, 255]),
            sigma=0.6,
            smooth_iters=2,
            keep_top_n=2,
        )
        if mesh is not None:
            layers[name] = mesh

    # 3. Fallback Brain Cortex (used only if AI weights are not loaded, e.g. on CI)
    if "cerebral_cortex" not in layers:
        head_mask = binary_fill_holes(vol > 0.12)
        inner_core = binary_erosion(head_mask, iterations=3)
        brain_vol = vol * inner_core.astype(np.float32)
        brain_vals = brain_vol[inner_core & (brain_vol > 0.08)]
        if len(brain_vals) > 0:
            cortex_level = float(np.clip(np.percentile(brain_vals, 40), 0.18, 0.45))
            cortex_mesh = build_mesh(
                brain_vol,
                level=cortex_level,
                spacing=spacing,
                color_rgba=[218, 150, 145, 255],
                sigma=0.45,
                smooth_iters=2,
            )
            if cortex_mesh is not None:
                layers["brain_cortex"] = cortex_mesh

    # Align and normalize all meshes together
    center = head_mesh.bounding_box.centroid
    scale = 1.0 / max(head_mesh.extents)

    scene = trimesh.Scene()
    for name, mesh in layers.items():
        mesh.apply_translation(-center)
        mesh.apply_scale(scale)
        scene.add_geometry(mesh, node_name=name, geom_name=name)

    glb_bytes = scene.export(file_type="glb")
    return Response(content=glb_bytes, media_type="model/gltf-binary")

build_smoothed_mesh = build_mesh