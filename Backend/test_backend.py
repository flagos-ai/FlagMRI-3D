import numpy as np
from fastapi.testclient import TestClient
from main import app, build_smoothed_mesh

client = TestClient(app)


def test_health_endpoint():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "FlagMRI-3D Backend"}


def test_accelerator_environment():
    """Logs the available AI chip/PyTorch runtime on the FlagOS runner."""
    try:
        import torch
        print(f"\nPyTorch version: {torch.__version__}")
        if torch.cuda.is_available():
            print(f"Accelerator detected: {torch.cuda.get_device_name(0)}")
        else:
            print("No CUDA-compatible device detected (running on CPU).")
    except ImportError:
        print("\nPyTorch not preinstalled in this environment.")


def test_3d_mesh_reconstruction():
    """Verifies Marching Cubes + Humphrey smoothing on a synthetic 3D sphere."""
    grid = np.ogrid[-16:16, -16:16, -16:16]
    sphere_mask = (grid[0]**2 + grid[1]**2 + grid[2]**2) <= 10**2

    mesh = build_smoothed_mesh(sphere_mask, spacing=(1.0, 1.0, 1.0), color_rgba=[218, 165, 160, 255])
    assert len(mesh.vertices) > 100
    assert len(mesh.faces) > 100
    glb_bytes = mesh.export(file_type="glb")
    assert len(glb_bytes) > 0