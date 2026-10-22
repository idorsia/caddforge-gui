import { field, row, section, select } from "./plugin_uikit.js";

const MOLSTAR_VERSION = "5.11.0";
const viewerBase = (window.__BASE_PATH__ || "") + "/static/vendor/molstar";
const MOLSTAR_JS = `${viewerBase}/molstar.js`;
const MOLSTAR_CSS = `${viewerBase}/molstar.css`;

let molstarLoadPromise = null;
let molstarScopedStyleInjected = false;

const ensureMolstarLoaded = async () => {
  if (window.molstar && window.molstar.Viewer) {
    return window.molstar;
  }
  if (molstarLoadPromise) {
    return molstarLoadPromise;
  }
  molstarLoadPromise = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[data-molstar-css="${MOLSTAR_VERSION}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = MOLSTAR_CSS;
      link.dataset.molstarCss = MOLSTAR_VERSION;
      document.head.appendChild(link);
    }

    const existingScript = document.querySelector(`script[data-molstar-js="${MOLSTAR_VERSION}"]`);
    if (existingScript) {
      existingScript.addEventListener("load", () => resolve(window.molstar));
      existingScript.addEventListener("error", () => reject(new Error("Failed to load Mol* script.")));
      return;
    }

    const script = document.createElement("script");
    script.src = MOLSTAR_JS;
    script.async = true;
    script.dataset.molstarJs = MOLSTAR_VERSION;
    script.onload = () => resolve(window.molstar);
    script.onerror = () => reject(new Error("Failed to load Mol* script."));
    document.head.appendChild(script);
  });
  return molstarLoadPromise;
};

const ensureMolstarScopedStyle = () => {
  if (molstarScopedStyleInjected) return;
  const style = document.createElement("style");
  style.dataset.molstarScoped = "true";
  style.textContent = `
    .cf-molstar-host {
      position: relative;
      width: 100%;
      height: 620px;
      max-height: 620px;
      overflow: hidden;
    }
    .cf-molstar-host .msp-plugin,
    .cf-molstar-host .msp-layout-expanded,
    .cf-molstar-host .msp-layout-standard {
      position: absolute !important;
      inset: 0 !important;
      width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
    }
  `;
  document.head.appendChild(style);
  molstarScopedStyleInjected = true;
};

const inferFormatFromName = (name = "") => {
  const lower = String(name).toLowerCase();
  if (lower.endsWith(".sdf")) return "sdf";
  if (lower.endsWith(".pdbqt")) return "pdbqt";
  if (lower.endsWith(".cif") || lower.endsWith(".mmcif")) return "mmcif";
  return "pdb";
};

const appendQuery = (url, key, value) => {
  const text = String(url || "");
  if (!text) return text;
  const sep = text.includes("?") ? "&" : "?";
  return `${text}${sep}${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`;
};

export const createDockingMolstarViewer = ({
  title = "3D Pose Viewer",
  description = "Inspect receptor and docked poses.",
  showReceptorControl = true,
  showPoseSelect = true,
  showSequenceButtons = true,
  enableKeyboardSequence = true,
} = {}) => {
  const panel = section(title);
  const note = document.createElement("div");
  note.textContent = description;
  note.style.color = "var(--muted, #64748b)";
  note.style.fontSize = "0.9rem";

  const poseSelect = select();
  const showReceptorSelect = select([
    { value: "yes", label: "Show receptor" },
    { value: "no", label: "Hide receptor" },
  ]);
  const loadButton = document.createElement("button");
  loadButton.type = "button";
  loadButton.textContent = "Load in Viewer";
  loadButton.style.padding = "0.45rem 0.75rem";
  loadButton.style.border = "1px solid var(--border, #cbd5e1)";
  loadButton.style.borderRadius = "0.5rem";
  loadButton.style.background = "var(--input-bg, #ffffff)";
  loadButton.style.color = "var(--ink, #0f172a)";
  loadButton.style.cursor = "pointer";

  const controlFields = [];
  if (showPoseSelect) {
    controlFields.push(
      field("Pose file", poseSelect, {
        tip: "Select a docked output file to visualize.",
      })
    );
  }
  if (showReceptorControl) {
    controlFields.push(field("Receptor", showReceptorSelect));
  }
  const controls = row(controlFields);
  controls.style.alignItems = "end";

  const viewerWrap = document.createElement("div");
  viewerWrap.classList.add("cf-molstar-host");
  viewerWrap.style.border = "1px solid var(--border, #e2e8f0)";
  viewerWrap.style.borderRadius = "0.6rem";
  viewerWrap.style.overflow = "hidden";
  viewerWrap.style.background = "var(--card, #ffffff)";

  const status = document.createElement("div");
  status.style.minHeight = "1.2rem";
  status.style.color = "var(--muted, #64748b)";
  status.style.fontSize = "0.9rem";

  const actions = document.createElement("div");
  actions.style.display = "flex";
  actions.style.gap = "0.5rem";
  actions.style.alignItems = "center";
  actions.style.flexWrap = "wrap";
  actions.appendChild(loadButton);
  const prevPoseButton = document.createElement("button");
  prevPoseButton.type = "button";
  prevPoseButton.textContent = "Prev Pose";
  prevPoseButton.style.padding = "0.45rem 0.75rem";
  prevPoseButton.style.border = "1px solid var(--border, #cbd5e1)";
  prevPoseButton.style.borderRadius = "0.5rem";
  prevPoseButton.style.background = "var(--input-bg, #ffffff)";
  prevPoseButton.style.color = "var(--ink, #0f172a)";
  prevPoseButton.style.cursor = "pointer";
  prevPoseButton.style.display = "none";
  const nextPoseButton = document.createElement("button");
  nextPoseButton.type = "button";
  nextPoseButton.textContent = "Next Pose";
  nextPoseButton.style.padding = "0.45rem 0.75rem";
  nextPoseButton.style.border = "1px solid var(--border, #cbd5e1)";
  nextPoseButton.style.borderRadius = "0.5rem";
  nextPoseButton.style.background = "var(--input-bg, #ffffff)";
  nextPoseButton.style.color = "var(--ink, #0f172a)";
  nextPoseButton.style.cursor = "pointer";
  nextPoseButton.style.display = "none";
  const poseIndexLabel = document.createElement("span");
  poseIndexLabel.style.color = "var(--muted, #64748b)";
  poseIndexLabel.style.fontSize = "0.9rem";
  poseIndexLabel.style.display = "none";
  if (showSequenceButtons) {
    actions.appendChild(prevPoseButton);
    actions.appendChild(nextPoseButton);
    actions.appendChild(poseIndexLabel);
  }

  panel.appendChild(note);
  if (controlFields.length) panel.appendChild(controls);
  panel.appendChild(actions);
  panel.appendChild(viewerWrap);
  panel.appendChild(status);

  let receptor = null;
  let poses = [];
  let viewer = null;
  let poseSequence = [];
  let poseSequenceIndex = -1;
  const prefetchedUrls = new Set();

  const setStatus = (message, tone = "info") => {
    status.textContent = message || "";
    if (tone === "error") {
      status.style.color = "var(--danger-dark, #b91c1c)";
    } else if (tone === "success") {
      status.style.color = "var(--brand-dark, #0f766e)";
    } else {
      status.style.color = "var(--muted, #64748b)";
    }
  };

  const ensureViewer = async () => {
    if (viewer) return viewer;
    setStatus("Loading Mol* viewer...");
    ensureMolstarScopedStyle();
    const molstar = await ensureMolstarLoaded();
    viewer = await molstar.Viewer.create(viewerWrap, {
      layoutIsExpanded: false,
      layoutShowControls: false,
      layoutShowRemoteState: false,
      layoutShowSequence: false,
      layoutShowLog: false,
      collapseLeftPanel: true,
    });
    return viewer;
  };

  const clearViewer = async () => {
    if (!viewer) return;
    try {
      await viewer.plugin.clear();
    } catch (err) {
      // ignore clear errors from plugin internals
    }
  };

  const tryApplyHydrogenFilter = async (viewerRef) => {
    const plugin = viewerRef?.plugin;
    if (!plugin) return;
    try {
      const structures = plugin?.managers?.structure?.hierarchy?.current?.structures || [];
      for (const structure of structures) {
        // Best-effort API call; if Mol* API version differs this safely falls back.
        // The goal is to hide non-polar hydrogens by default to declutter the scene.
        // eslint-disable-next-line no-await-in-loop
        await plugin?.builders?.structure?.representation?.applyPreset?.(structure.cell, "auto", {
          representationPresetParams: {
            ignoreHydrogens: true,
            ignoreHydrogensVariant: "non-polar",
          },
        });
      }
    } catch (err) {
      // no-op: keep default rendering if API support differs
    }
  };

  const loadSelected = async () => {
    const pose = poses.find((item) => item.id === poseSelect.value) || null;
    return loadPose(pose);
  };

  const resolvePoseSource = (pose, { useComplex = true } = {}) => {
    if (!pose) return { url: null, format: null };
    if (useComplex && pose.complexUrl) {
      return {
        url: appendQuery(pose.complexUrl, "hide_ligand_h", "true"),
        format: "pdb",
      };
    }
    return {
      url: pose.noHUrl || pose.url,
      format: pose.format || inferFormatFromName(pose.name),
    };
  };

  const prefetchPose = (pose) => {
    const source = resolvePoseSource(pose, {
      useComplex: showReceptorControl ? showReceptorSelect.value === "yes" : true,
    });
    if (!source.url || prefetchedUrls.has(source.url)) return;
    prefetchedUrls.add(source.url);
    fetch(source.url, { credentials: "same-origin", cache: "force-cache" }).catch(() => {
      prefetchedUrls.delete(source.url);
    });
  };

  const prefetchAdjacentSequence = (index) => {
    if (!poseSequence.length) return;
    const total = poseSequence.length;
    const left = poseSequence[((index - 1) % total + total) % total];
    const right = poseSequence[(index + 1) % total];
    prefetchPose(left);
    prefetchPose(right);
  };

  const updateSequenceControls = () => {
    if (!showSequenceButtons) {
      prevPoseButton.style.display = "none";
      nextPoseButton.style.display = "none";
      poseIndexLabel.style.display = "none";
      return;
    }
    const hasSequence = Array.isArray(poseSequence) && poseSequence.length > 0;
    prevPoseButton.style.display = hasSequence ? "inline-block" : "none";
    nextPoseButton.style.display = hasSequence ? "inline-block" : "none";
    poseIndexLabel.style.display = hasSequence ? "inline-block" : "none";
    if (!hasSequence) {
      poseIndexLabel.textContent = "";
      prevPoseButton.disabled = true;
      nextPoseButton.disabled = true;
      return;
    }
    const total = poseSequence.length;
    const idx = Math.max(0, Math.min(poseSequenceIndex, total - 1));
    poseSequenceIndex = idx;
    const current = poseSequence[idx];
    poseIndexLabel.textContent = `${idx + 1}/${total}${current?.name ? ` - ${current.name}` : ""}`;
    prevPoseButton.disabled = total < 2;
    nextPoseButton.disabled = total < 2;
  };

  const loadSequenceIndex = async (index) => {
    if (!poseSequence.length) return;
    const total = poseSequence.length;
    const nextIndex = ((index % total) + total) % total;
    poseSequenceIndex = nextIndex;
    updateSequenceControls();
    const pose = poseSequence[nextIndex];
    await loadPose(pose);
    prefetchAdjacentSequence(nextIndex);
  };

  const loadPose = async (pose) => {
    if (!pose && !receptor) {
      setStatus("No structures available to display.");
      return;
    }
    try {
      const viewerRef = await ensureViewer();
      await clearViewer();
      const receptorVisible = showReceptorControl ? showReceptorSelect.value === "yes" : true;
      if (receptorVisible && pose?.complexUrl) {
        const complexSource = resolvePoseSource(pose, { useComplex: true });
        await viewerRef.loadStructureFromUrl(
          complexSource.url,
          complexSource.format || "pdb",
          false
        );
        await tryApplyHydrogenFilter(viewerRef);
        setStatus("Viewer updated (complex mode).", "success");
        return;
      }
      if (receptorVisible && receptor?.url) {
        await viewerRef.loadStructureFromUrl(
          receptor.url,
          receptor.format || inferFormatFromName(receptor.name),
          false
        );
      }
      if (pose) {
        const ligandSource = resolvePoseSource(pose, { useComplex: false });
        if (ligandSource.url) {
          await viewerRef.loadStructureFromUrl(
            ligandSource.url,
            ligandSource.format || pose.format || inferFormatFromName(pose.name),
            false
          );
        }
      }
      await tryApplyHydrogenFilter(viewerRef);
      setStatus("Viewer updated.", "success");
    } catch (err) {
      setStatus(`Viewer failed: ${err?.message || err}`, "error");
    }
  };

  loadButton.onclick = loadSelected;
  const updateToggleAvailability = () => {
    if (!showReceptorControl) return;
    showReceptorSelect.disabled = !receptor;
  };
  poseSelect.onchange = async () => {
    updateToggleAvailability();
    await loadSelected();
  };
  prevPoseButton.onclick = async () => {
    await loadSequenceIndex(poseSequenceIndex - 1);
  };
  nextPoseButton.onclick = async () => {
    await loadSequenceIndex(poseSequenceIndex + 1);
  };

  const setDataset = async ({ receptorFile = null, poseFiles = [] } = {}) => {
    receptor = receptorFile;
    poses = poseFiles.map((item, idx) => ({
      id: item.id || `pose-${idx}`,
      name: item.name || `Pose ${idx + 1}`,
      url: item.url,
      rawUrl: item.rawUrl || null,
      noHUrl: item.noHUrl || null,
      complexUrl: item.complexUrl || null,
      format: item.format,
      surroundingsUrl: item.surroundingsUrl || null,
    }));

    poseSelect.replaceChildren();
    poses.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name;
      poseSelect.appendChild(option);
    });
    if (!poses.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No pose files";
      poseSelect.appendChild(option);
    }

    if (showReceptorControl) {
      showReceptorSelect.disabled = !receptor;
      if (!receptor) {
        showReceptorSelect.value = "no";
      } else if (showReceptorSelect.value !== "yes" && showReceptorSelect.value !== "no") {
        showReceptorSelect.value = "yes";
      }
    }
    if (!receptor && !poses.length) {
      setStatus("No receptor/pose artifacts found for this job.");
      return;
    }
    updateToggleAvailability();
    await loadSelected();
    if (poseSequenceIndex >= 0) {
      prefetchAdjacentSequence(poseSequenceIndex);
    }
  };

  const setPoseSequence = (sequence = []) => {
    poseSequence = (sequence || []).map((item, idx) => ({
      id: item.id || `sequence-${idx}`,
      name: item.name || `Pose ${idx + 1}`,
      url: item.url,
      rawUrl: item.rawUrl || null,
      noHUrl: item.noHUrl || null,
      complexUrl: item.complexUrl || null,
      format: item.format || inferFormatFromName(item.name || ""),
      surroundingsUrl: item.surroundingsUrl || null,
    }));
    poseSequenceIndex = poseSequence.length ? 0 : -1;
    updateSequenceControls();
  };

  const selectSequenceById = async (sequenceId, { autoLoad = true } = {}) => {
    const idx = poseSequence.findIndex((item) => item.id === sequenceId);
    if (idx < 0) return false;
    poseSequenceIndex = idx;
    updateSequenceControls();
    if (autoLoad) {
      await loadSequenceIndex(idx);
    }
    return true;
  };

  const selectPoseById = async (poseId, { autoLoad = true } = {}) => {
    const hit = poses.find((item) => item.id === poseId);
    if (!hit) return false;
    poseSelect.value = hit.id;
    if (autoLoad) {
      await loadSelected();
    }
    return true;
  };

  const loadAdhocPose = async (poseLike) => {
    const pose = poseLike
      ? {
          id: poseLike.id || "__adhoc__",
          name: poseLike.name || "Selected ligand",
          url: poseLike.url,
          rawUrl: poseLike.rawUrl || null,
          noHUrl: poseLike.noHUrl || null,
          complexUrl: poseLike.complexUrl || null,
          format: poseLike.format || inferFormatFromName(poseLike.name || ""),
          surroundingsUrl: poseLike.surroundingsUrl || null,
        }
      : null;
    await loadPose(pose);
  };

  const isInteractiveInput = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button") return true;
    return Boolean(el.isContentEditable);
  };
  document.addEventListener("keydown", async (event) => {
    if (!panel.isConnected || panel.offsetParent === null) return;
    if (isInteractiveInput(event.target)) return;
    if (!enableKeyboardSequence || !showSequenceButtons) return;
    if (!poseSequence.length) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      await loadSequenceIndex(poseSequenceIndex - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      await loadSequenceIndex(poseSequenceIndex + 1);
    }
  });

  return {
    panel,
    setDataset,
    setPoseSequence,
    selectSequenceById,
    setStatus,
    selectPoseById,
    loadAdhocPose,
  };
};
