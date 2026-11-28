# Sample MRI Test Data (`FlagMRI-3D`)

This folder contains anonymized, publicly available DICOM MRI series used to test and validate the **FlagMRI-3D** frontend viewer and 3D reconstruction backend.

## Included Dataset

### 1. Brain T1 Stealth (`T1_Brain_STEALTH_2MM/`)
* **Series Number & Description:** `#201 _T1_Brain STEALTH 2MM`
* **Modality:** `MR` (T1-weighted Brain MRI)
* **Slice Count:** `90` slices
* **Image Matrix:** `256 × 256` pixels
* **In-Plane Pixel Spacing:** `0.90 × 0.90 mm`
* **Slice Spacing (Z-Step):** `2.00 mm`
* **3D Reconstruction Status:** 3D Ready (coherent single series with valid `ImagePositionPatient` spatial coordinates)
* **Source:** Publicly available de-identified DICOM sample from [Saga IT DICOM Samples](https://saga-it.com/dicom/samples) (sourced from the NCI Imaging Data Commons).

## Suggested Folder Structure

```text
SampleData/
├── README.md
└── T1_Brain_STEALTH_2MM/
    ├── instance-0001.dcm
    ├── instance-0002.dcm
    └── ... (90 .dcm files)
```

## How to Test

### Frontend (4-Panel Clinical Viewer)
1. Start the frontend dev server from `Frontend/` (`npm run dev`) and open `http://localhost:5173/`.
2. Drag and drop the `T1_Brain_STEALTH_2MM/` folder directly onto the browser window (or click **Load DICOMs** and select all 90 `.dcm` files).
3. Verify that the **Metadata Inspector** reports `90 / 90` files parsed, `1` series found, and a **3D Ready** badge.

### Backend (3D Atlas Mesh Reconstruction)
1. Start the FastAPI server from `Backend/` (`uvicorn main:app --reload --port 8000`).
2. Upload the 90 `.dcm` files to the `/reconstruct-3d` endpoint (or trigger it directly from the Frontend UI once connected) to generate the sculpted `.glb` 3D model.

## Privacy & Licensing Notice
All datasets stored in this directory are strictly **de-identified, publicly accessible research/sample scans**. Do **not** commit any private or personally identifiable patient DICOM files to this repository.