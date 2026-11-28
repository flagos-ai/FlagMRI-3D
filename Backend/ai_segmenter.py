import sys
from pathlib import Path
from typing import Dict
import numpy as np
import torch
from monai.bundle import ConfigParser
from monai.inferers import sliding_window_inference

BUNDLE_DIR = Path(__file__).parent / "models" / "wholeBrainSeg_Large_UNEST_segmentation"
MODEL_PATH = BUNDLE_DIR / "models" / "model.pt"
CONFIG_PATH = BUNDLE_DIR / "configs" / "inference.json"

# Maps the 133 BrainCOLOR / SLANT labels into 7 clinical 3D regions
ANATOMY_GROUPS = {
    "ventricles": {4, 11, 49, 50, 51, 52},
    "brainstem": {35},
    "cerebellum": {38, 39, 40, 41, 71, 72, 73},
    "hippocampus_amygdala": {31, 32, 47, 48},
    "deep_gray_matter": {23, 30, 36, 37, 55, 56, 57, 58, 59, 60, 75, 76},
    "white_matter": {44, 45},
    # All remaining cortical labels (100..207) map to cerebral_cortex
}


def get_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda")
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


class MonaiWholeBrainSegmenter:
    """MONAI 3D UNesT Whole-Brain Parcellation (133 labels -> 7 anatomical regions)."""

    def __init__(self):
        self.device = get_device()
        self.weights_loaded = False
        self.model = None

        if MODEL_PATH.exists() and CONFIG_PATH.exists():
            if str(BUNDLE_DIR) not in sys.path:
                sys.path.insert(0, str(BUNDLE_DIR))

            parser = ConfigParser()
            parser.read_config(str(CONFIG_PATH))
            self.model = parser.get_parsed_content("network_def").to(self.device)

            state = torch.load(MODEL_PATH, map_location=self.device, weights_only=True)
            if isinstance(state, dict) and "model" in state:
                state = state["model"]
            self.model.load_state_dict(state)
            self.model.eval()
            self.weights_loaded = True

    def predict(self, vol_zyx: np.ndarray) -> Dict[str, np.ndarray]:
        if not self.weights_loaded or self.model is None:
            return {}

        # Normalize intensity to [0, 1] and prepare (1, 1, Z, Y, X) tensor
        vol = vol_zyx.astype(np.float32)
        x_tensor = torch.from_numpy(vol[None, None, ...]).to(self.device)

        with torch.no_grad():
            logits = sliding_window_inference(
                inputs=x_tensor,
                roi_size=(96, 96, 96),
                sw_batch_size=1,
                predictor=self.model,
                overlap=0.25,
            )
            labels = torch.argmax(logits, dim=1)[0].cpu().numpy()  # (Z, Y, X)

        results = {}
        assigned = np.zeros_like(labels, dtype=bool)

        for group_name, label_ids in ANATOMY_GROUPS.items():
            mask = np.isin(labels, list(label_ids))
            if mask.sum() > 30:
                results[group_name] = mask.astype(np.float32)
                assigned |= mask

        # Remaining non-background brain labels -> Cerebral Cortex
        cortex_mask = (labels > 0) & (~assigned)
        if cortex_mask.sum() > 50:
            results["cerebral_cortex"] = cortex_mask.astype(np.float32)

        return results


segmenter = MonaiWholeBrainSegmenter()