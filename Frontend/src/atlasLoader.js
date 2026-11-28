import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const clipPlanes = {
  x: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 9999),
  y: new THREE.Plane(new THREE.Vector3(0, -1, 0), 9999),
  z: new THREE.Plane(new THREE.Vector3(0, 0, -1), 9999),
};

// Supports both current layers and upcoming MONAI brain + tumor labels
const LAYER_STYLES = {
  head_skin:       { label: "Head / Skin",     color: 0xe1c3af, hex: "#e1c3af", opacity: 0.18, order: 5 },
  brain_cortex:    { label: "Brain Cortex",    color: 0xda9691, hex: "#da9691", opacity: 0.65, order: 4 },
  white_matter:    { label: "White Matter",    color: 0xf5e8b9, hex: "#f5e8b9", opacity: 0.90, order: 3 },
  ventricles_csf:  { label: "Ventricles",      color: 0x40c4ff, hex: "#40c4ff", opacity: 1.00, order: 2 },
  edema:           { label: "Peritumoral Edema", color: 0xffd54f, hex: "#ffd54f", opacity: 0.55, order: 3 },
  tumor_core:      { label: "Tumor Core",      color: 0xff5252, hex: "#ff5252", opacity: 1.00, order: 1 },
  enhancing_tumor: { label: "Enhancing Tumor", color: 0xe040fb, hex: "#e040fb", opacity: 1.00, order: 1 },
};

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function ensureAtlasLighting(scene) {
  if (scene.getObjectByName("flagmri_atlas_lights")) return;

  const lightGroup = new THREE.Group();
  lightGroup.name = "flagmri_atlas_lights";

  const hemi = new THREE.HemisphereLight(0xffffff, 0x444466, 1.4);
  const frontDir = new THREE.DirectionalLight(0xffffff, 1.2);
  frontDir.position.set(2, 3, 4);
  const backDir = new THREE.DirectionalLight(0xddeeff, 0.9);
  backDir.position.set(-2, -1, -4);

  lightGroup.add(hemi, frontDir, backDir);
  scene.add(lightGroup);
}

export async function build3DAtlas(dicomFiles, scene, renderer) {
  if (renderer) renderer.localClippingEnabled = true;

  const formData = new FormData();
  for (const file of dicomFiles) formData.append("files", file);

  const response = await fetch("http://127.0.0.1:8000/reconstruct-3d", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Reconstruction failed: ${err}`);
  }

  const glbBuffer = await response.arrayBuffer();
  const loader = new GLTFLoader();

  return new Promise((resolve, reject) => {
    loader.parse(
      glbBuffer,
      "",
      (gltf) => {
        ensureAtlasLighting(scene);

        const old = scene.getObjectByName("flagmri_3d_atlas");
        if (old) scene.remove(old);

        const atlasGroup = gltf.scene;
        atlasGroup.name = "flagmri_3d_atlas";

        atlasGroup.traverse((child) => {
          if (child.isMesh) {
            child.geometry.computeVertexNormals();
            const style = LAYER_STYLES[child.name] || {
              label: child.name.replace(/_/g, " "),
              color: 0xcccccc,
              hex: "#cccccc",
              opacity: 0.9,
              order: 2,
            };

            child.userData.defaultOpacity = style.opacity;
            child.userData.label = style.label;
            child.userData.hex = style.hex;

            child.material = new THREE.MeshStandardMaterial({
              color: style.color,
              roughness: 0.45,
              metalness: 0.05,
              transparent: true,
              opacity: style.opacity,
              depthWrite: style.opacity >= 0.95,
              side: THREE.DoubleSide,
              clippingPlanes: [clipPlanes.x, clipPlanes.y, clipPlanes.z],
              clipShadows: true,
            });
            child.renderOrder = style.order;
          }
        });

        const box = new THREE.Box3().setFromObject(atlasGroup);
        atlasGroup.userData.bounds = {
          x: [box.min.x, box.max.x],
          y: [box.min.y, box.max.y],
          z: [box.min.z, box.max.z],
        };

        clipPlanes.x.constant = box.max.x + 1;
        clipPlanes.y.constant = box.max.y + 1;
        clipPlanes.z.constant = box.max.z + 1;

        scene.add(atlasGroup);
        resolve(atlasGroup);
      },
      (error) => reject(error)
    );
  });
}

export function getAtlasLayers(atlasGroup) {
  if (!atlasGroup) return [];
  const layers = [];
  atlasGroup.traverse((child) => {
    if (child.isMesh) {
      layers.push({
        name: child.name,
        label: child.userData.label || child.name,
        hex: child.userData.hex || "#cccccc",
      });
    }
  });
  return layers;
}

// Pass targetName = null to show all structures; pass a layer name to isolate it
export function isolateLayer(atlasGroup, targetName) {
  if (!atlasGroup) return;
  atlasGroup.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    if (!targetName) {
      const def = child.userData.defaultOpacity ?? 0.9;
      child.material.opacity = def;
      child.material.depthWrite = def >= 0.95;
      child.visible = true;
    } else if (child.name === targetName) {
      child.material.opacity = 1.0;
      child.material.depthWrite = true;
      child.visible = true;
    } else {
      child.material.opacity = 0.10;
      child.material.depthWrite = false;
      child.visible = true;
    }
  });
}

export function pickAtlasLayer(event, camera, renderer, atlasGroup) {
  if (!atlasGroup || !atlasGroup.visible) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(atlasGroup.children, true);
  return hits.length > 0 ? hits[0].object.name : null;
}

export function setAtlasClip(atlasGroup, axis, enabled, normalizedValue) {
  if (!atlasGroup || !atlasGroup.userData.bounds) return;
  const [min, max] = atlasGroup.userData.bounds[axis];
  if (!enabled) {
    clipPlanes[axis].constant = max + 1;
    return;
  }
  const t = Math.max(0, Math.min(1, Number(normalizedValue)));
  clipPlanes[axis].constant = min + t * (max - min);
}