import io
from typing import List
import numpy as np
import pydicom
import trimesh
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from scipy.ndimage import gaussian_filter, binary_fill_holes, binary_erosion
from skimage import measure

app = FastAPI(title="FlagMRI-3D Atlas Reconstruction Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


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


def build_smoothed_mesh(binary_mask: np.ndarray, spacing: tuple, color_rgba: list) -> trimesh.Trimesh:
    smooth_vol = gaussian_filter(binary_mask.astype(np.float32), sigma=1.1)
    verts, faces, _, _ = measure.marching_cubes(
        smooth_vol, level=0.45, spacing=spacing
    )

    # Convert (Z, Y, X) volume coordinates to Three.js (X, Y_up, Z_depth)
    verts_three = np.column_stack([verts[:, 2], verts[:, 0], verts[:, 1]])
    mesh = trimesh.Trimesh(vertices=verts_three, faces=faces, process=True)

    components = mesh.split(only_watertight=False)
    if components:
        mesh = max(components, key=lambda m: len(m.faces))

    trimesh.smoothing.filter_humphrey(mesh, alpha=0.1, beta=0.5, iterations=8)
    mesh.visual.face_colors = color_rgba
    return mesh


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "FlagMRI-3D Backend"}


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

    # Layer 1: Outer Head / Skin Surface
    head_mask = binary_fill_holes(vol > 0.12)
    head_mesh = build_smoothed_mesh(head_mask, (sz, sy, sx), [225, 195, 175, 255])

    # Layer 2: Inner Brain approximation (placeholder until AI segmentation model is plugged in)
    inner_core = binary_erosion(head_mask, iterations=5)
    brain_mask = inner_core & (vol > 0.22)
    brain_mesh = build_smoothed_mesh(brain_mask, (sz, sy, sx), [218, 165, 160, 255])

    center = head_mesh.bounding_box.centroid
    scale = 1.0 / max(head_mesh.extents)
    for m in (head_mesh, brain_mesh):
        m.apply_translation(-center)
        m.apply_scale(scale)

    scene = trimesh.Scene()
    scene.add_geometry(head_mesh, node_name="head_skin", geom_name="head_skin")
    scene.add_geometry(brain_mesh, node_name="brain_cortex", geom_name="brain_cortex")

    glb_bytes = scene.export(file_type="glb")
    return Response(content=glb_bytes, media_type="model/gltf-binary")