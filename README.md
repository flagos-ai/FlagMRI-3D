# FlagMRI-3D

**FlagMRI-3D** is an open-source, web-based 3D medical MRI visualization and AI parcellation platform co-developed by **Dr. Rahma M. Tolba** and **BAAI / FlagOS**. It converts volumetric brain MRI DICOM series into interactive, navigable, and sliceable 3D anatomical models directly in a standard web browser using WebGL and glTF 2.0 (`.glb`), ready to integrate with AI models for highlighting anatomical structures and abnormalities.

## Demo

<!-- Drag and drop your demo video (.mp4 or .mov, under 10 MB) right here in the GitHub editor. Leave the generated link on its own line with a blank line above it so GitHub renders the inline video player. -->

https://github.com/user-attachments/assets/355671c1-4fa5-4506-8113-669eef2da6f6

## Key Features

- **4-Panel Clinical Browser Viewer:** Synchronized Axial, Coronal, and Sagittal Multi-Planar Reconstruction (MPR) slicing alongside an interactive 3D WebGL viewport—no specialized workstation software required.
- **3D AI Whole-Brain Parcellation:** Powered by **MONAI UNesT (Large)**, segmenting 133 neuro-anatomical labels and grouping them into 7 color-coded brain regions (`ventricles`, `brainstem`, `cerebellum`, `hippocampus_amygdala`, `deep_gray_matter`, `white_matter`, `cerebral_cortex`) plus `Head / Skin`.
- **Interactive Structure Isolation & Export:** Toggle or isolate individual brain structures in real time and export 3D meshes in glTF 2.0 (`.glb`) format.
- **FlagOS CI Validated:** Automated backend and 3D mesh reconstruction tests (`pytest`) verified on FlagOS self-hosted computing runners (`corex501`).

---

## Sample MRI Test Data

To keep the repository lightweight, sample DICOM files are not bundled in this repository (`SampleData/` is intentionally kept empty). You can download the exact brain MRI series used in the demo video from **Saga IT** (CC-BY licensed, sourced from NCI Imaging Data Commons):

- **Website:** [Saga IT – Sample DICOM Files](https://saga-it.com/dicom/samples)
- **Dataset:** Under the **MRI** tab, download **"Head MRI: Vestibular Schwannoma Routine MRI"** (full series `.zip`).

Unzip the downloaded archive so that all `.dcm` slices are inside a single directory before loading it in the app.

---

## How to Run FlagMRI-3D Locally

### Prerequisites
- **Python 3.9+** (for the FastAPI + PyTorch/MONAI backend)
- **Node.js 18+** & **npm** (for the React + Three.js frontend)
- **MONAI UNesT Weights:** Place the pretrained weights inside `Backend/models/` *(excluded from Git due to file size)*.

### 1. Start the Backend (FastAPI + MONAI)

Open a terminal in the repository root and run:

```bash
cd Backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

Start the API server:

- **macOS (Apple Silicon / MPS):**
  ```bash
  PYTORCH_ENABLE_MPS_FALLBACK=1 uvicorn main:app --reload --port 8000
  ```
- **Linux / Windows (CUDA or CPU):**
  ```bash
  uvicorn main:app --reload --port 8000
  ```

Wait until you see `Application startup complete.` in the terminal.

### 2. Start the Frontend (React + Three.js)

Open a **second terminal** in the repository root and run:

```bash
cd Frontend
npm install
npm run dev
```

### 3. Open in Browser

1. Go to **`http://localhost:5173`** in Chrome.
2. Click **Load DICOM Folder** and select your unzipped MRI DICOM folder.
3. Click **AI 3D Brain** to run MONAI UNesT segmentation and render the 7-region 3D model.

---

## Running Backend Tests (FlagOS CI)

To run the automated health, environment, and 3D mesh reconstruction test suite locally:

```bash
cd Backend
source venv/bin/activate
pytest test_backend.py -v -s
```

---
  
## License

See the [LICENSE](LICENSE) file for details.
