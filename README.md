# FlagMRI-3D

An interactive clinical 3D MRI reconstruction and visualization workstation built for the **FlagOS** multi-chip AI ecosystem.

## Overview
FlagMRI-3D takes standard 2D medical DICOM (`.dcm`) slices, reconstructs multi-layer 3D anatomical surfaces (`head_skin` and `brain_cortex`) using Marching Cubes and Humphrey smoothing, and exports a lightweight `.glb` 3D Atlas for real-time browser visualization.

## Architecture
- **`Frontend/`**: Interactive 4-panel clinical viewer (Axial, Coronal, Sagittal + 3D Atlas viewport).
- **`Backend/`**: Python/FastAPI server handling DICOM sorting, 3D volume normalization, surface reconstruction, and `.glb` export (`/health`, `/reconstruct-3d`).
- **`SampleData/`**: Dataset citations and local loading instructions (large `.dcm` files are kept local to keep the repository lightweight).
- **`.github/workflows/flagos-ci.yml`**: Automated CI testing across FlagOS domestic AI accelerators.

## FlagOS Hardware Support
Tested via `flagos-ai` organization runners:
- **Iluvatar CoreX** (`corex501`) — Verified
- **MetaX MACA** (`metax310` / `metax381`) — Configured

## Quick Start (Local)

### Backend
```bash
cd Backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```
Verify at `http://127.0.0.1:8000/health`.

### Frontend
```bash
cd Frontend
npm install
npm run dev
```

## Roadmap
- [x] FastAPI 3D reconstruction backend (`/reconstruct-3d`)
- [x] Automated FlagOS CI workflow (`corex501`, `metax310`)
- [ ] Connect Frontend 3D viewport to `/reconstruct-3d` `.glb` output
- [ ] Integrate PyTorch/MONAI 3D brain & tumor segmentation accelerated by FlagOS
