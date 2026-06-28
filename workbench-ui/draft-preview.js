const draftForm = document.querySelector("#draftForm");
const draftNameInput = document.querySelector("#draftName");
const draftTitle = document.querySelector("#draftTitle");
const draftMeta = document.querySelector("#draftMeta");
const playToggle = document.querySelector("#playToggle");
const timeLabel = document.querySelector("#timeLabel");
const timeSlider = document.querySelector("#timeSlider");
const stage = document.querySelector("#stage");
const summaryGrid = document.querySelector("#summaryGrid");
const activeSceneLabel = document.querySelector("#activeSceneLabel");
const activeScene = document.querySelector("#activeScene");
const activeTextCount = document.querySelector("#activeTextCount");
const activeTexts = document.querySelector("#activeTexts");
const sceneCount = document.querySelector("#sceneCount");
const sceneList = document.querySelector("#sceneList");
const templateCount = document.querySelector("#templateCount");
const templateUsage = document.querySelector("#templateUsage");

let preview = null;
let currentTime = 0;
let playing = false;
let playStartedAt = 0;
let playBaseTime = 0;
let rafId = 0;

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const formatTime = (seconds) => {
  const value = Math.max(0, Number(seconds || 0));
  const minutes = Math.floor(value / 60);
  const rest = value - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${rest.toFixed(3).padStart(6, "0")}`;
};

const activeAt = (items, time) => items.filter((item) => item.start <= time && item.end > time);

const findScene = (time) => {
  const scenes = preview?.scenes || [];
  return scenes.find((scene) => scene.start <= time && scene.end > time) || scenes.find((scene) => scene.start >= time) || scenes.at(-1) || null;
};

const layerStyle = (segment) => {
  const clip = segment.clip || {};
  const x = 50 + Number(clip.x || 0) * 50;
  const y = 50 - Number(clip.y || 0) * 50;
  const scale = Math.max(0.2, Number(clip.scale_x || 1));
  const fontSize = Math.max(10, Math.min(96, Number(segment.font_size || 28) * 2.1 * scale));
  const alpha = Math.max(0.1, Math.min(1, Number(clip.alpha ?? 1)));
  const rotation = Number(clip.rotation || 0);
  return [
    `left:${x}%`,
    `top:${y}%`,
    `font-size:${fontSize}px`,
    `color:${segment.text_color || "#fff"}`,
    `opacity:${alpha}`,
    `transform:translate(-50%,-50%) rotate(${rotation}deg)`,
  ].join(";");
};

const renderStage = () => {
  if (!preview) return;
  const activeText = activeAt(preview.text_segments || [], currentTime)
    .filter((segment) => segment.visible !== false)
    .sort((a, b) => a.render_index - b.render_index);

  stage.innerHTML = activeText.length
    ? activeText
        .map(
          (segment) => `
            <div class="text-layer" style="${layerStyle(segment)}" title="${escapeHtml(segment.id)}">
              ${escapeHtml(segment.text)}
            </div>
          `,
        )
        .join("")
    : '<div class="stage-empty">当前时间点没有文字层</div>';
};

const renderActiveDetails = () => {
  const duration = preview?.meta?.duration || 0;
  timeLabel.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
  timeSlider.value = String(currentTime);

  const scene = findScene(currentTime);
  activeSceneLabel.textContent = scene ? `${scene.scene_id} · ${scene.template_id}` : "";
  activeScene.innerHTML = scene
    ? `
      <div class="detail-item">
        <strong>${escapeHtml(scene.scene_id)} · ${escapeHtml(scene.template_id)}</strong>
        <span>${formatTime(scene.start)} - ${formatTime(scene.end)} · ${scene.duration.toFixed(3)}s</span>
        <div class="tag-row">
          ${scene.duration_action ? `<span class="tag warning">${escapeHtml(scene.duration_action)}</span>` : ""}
          ${scene.placeholder_needed ? '<span class="tag danger">placeholder</span>' : ""}
          ${scene.requires_manual_review ? '<span class="tag warning">manual review</span>' : ""}
        </div>
      </div>
      ${scene.replacements
        .map(
          (item) => `
            <div class="detail-item">
              <strong>${escapeHtml(item.text || "(empty)")}</strong>
              <span>${escapeHtml(item.slot_id)} · ${escapeHtml(item.reason)}</span>
            </div>
          `,
        )
        .join("")}
    `
    : '<div class="detail-item"><strong>无场景</strong></div>';

  const activeText = activeAt(preview?.text_segments || [], currentTime).filter((segment) => segment.visible !== false);
  activeTextCount.textContent = `${activeText.length} 层`;
  activeTexts.innerHTML = activeText.length
    ? activeText
        .map(
          (segment) => `
            <div class="detail-item">
              <strong>${escapeHtml(segment.text || "(empty)")}</strong>
              <span>track ${segment.track_index} · ${formatTime(segment.start)} - ${formatTime(segment.end)} · render ${segment.render_index}</span>
            </div>
          `,
        )
        .join("")
    : '<div class="detail-item"><strong>当前没有活跃文本</strong></div>';

  for (const item of sceneList.querySelectorAll(".scene-item")) {
    item.classList.toggle("is-active", item.dataset.sceneId === scene?.scene_id);
  }
};

const renderSummary = () => {
  const summary = preview.summary || {};
  const metrics = [
    ["轨道", summary.track_count],
    ["文本层", summary.text_segment_count],
    ["场景", summary.scene_count],
    ["模板", summary.template_count],
    ["校验", summary.validation_ok === null ? "无" : summary.validation_ok ? "通过" : "失败"],
    ["时长", formatTime(preview.meta.duration)],
  ];
  summaryGrid.innerHTML = metrics
    .map(
      ([label, value]) => `
        <div class="metric">
          <label>${escapeHtml(label)}</label>
          <strong>${escapeHtml(value)}</strong>
        </div>
      `,
    )
    .join("");
};

const renderLists = () => {
  sceneCount.textContent = `${preview.scenes.length} 个`;
  sceneList.innerHTML = preview.scenes
    .map(
      (scene) => `
        <div class="scene-item" data-scene-id="${escapeHtml(scene.scene_id)}" data-start="${scene.start}">
          <strong>${escapeHtml(scene.scene_id)} · ${escapeHtml(scene.template_id)}</strong>
          <span>${formatTime(scene.start)} - ${formatTime(scene.end)} · ${scene.replacements.map((item) => item.text).filter(Boolean).join(" / ")}</span>
        </div>
      `,
    )
    .join("");

  templateCount.textContent = `${preview.summary.template_count} 套`;
  const total = Math.max(1, preview.summary.scene_count || 0);
  templateUsage.innerHTML = preview.summary.template_usage
    .map((item) => {
      const ratio = ((item.count / total) * 100).toFixed(1);
      return `
        <div class="template-item">
          <strong>${escapeHtml(item.template_id)} · ${item.count} 次</strong>
          <span>${ratio}%</span>
        </div>
      `;
    })
    .join("");

  sceneList.querySelectorAll(".scene-item").forEach((item) => {
    item.addEventListener("click", () => {
      setTime(Number(item.dataset.start || 0));
    });
  });
};

const renderAll = () => {
  if (!preview) return;
  draftTitle.textContent = preview.draft_name;
  draftMeta.textContent = `${preview.meta.canvas.width}x${preview.meta.canvas.height} · ${formatTime(preview.meta.duration)}`;
  timeSlider.max = String(preview.meta.duration || 1);
  renderSummary();
  renderLists();
  renderStage();
  renderActiveDetails();
};

const setTime = (value) => {
  const duration = preview?.meta?.duration || 0;
  currentTime = Math.max(0, Math.min(duration, Number(value || 0)));
  renderStage();
  renderActiveDetails();
};

const tick = () => {
  if (!playing || !preview) return;
  const elapsed = (performance.now() - playStartedAt) / 1000;
  const next = playBaseTime + elapsed;
  if (next >= preview.meta.duration) {
    playing = false;
    playToggle.textContent = "播放";
    setTime(preview.meta.duration);
    return;
  }
  setTime(next);
  rafId = requestAnimationFrame(tick);
};

const setPlaying = (value) => {
  playing = value;
  playToggle.textContent = playing ? "暂停" : "播放";
  if (playing) {
    playStartedAt = performance.now();
    playBaseTime = currentTime;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  } else {
    cancelAnimationFrame(rafId);
  }
};

const loadPreview = async (draftName = "") => {
  setPlaying(false);
  draftTitle.textContent = "加载中";
  const query = draftName ? `?draft=${encodeURIComponent(draftName)}` : "";
  const response = await fetch(`/api/draft-preview${query}`);
  const data = await response.json();
  if (!data.ok) {
    draftTitle.textContent = "加载失败";
    draftMeta.textContent = data.message || data.code || "unknown error";
    return;
  }
  preview = data;
  draftNameInput.value = data.draft_name;
  currentTime = 0;
  renderAll();
};

draftForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = new FormData(draftForm).get("draft") || "";
  const url = new URL(window.location.href);
  if (name) url.searchParams.set("draft", name);
  else url.searchParams.delete("draft");
  window.history.replaceState(null, "", url);
  loadPreview(String(name));
});

timeSlider.addEventListener("input", () => {
  setPlaying(false);
  setTime(Number(timeSlider.value || 0));
});

playToggle.addEventListener("click", () => {
  if (!preview) return;
  if (currentTime >= preview.meta.duration) setTime(0);
  setPlaying(!playing);
});

const initialUrl = new URL(window.location.href);
loadPreview(initialUrl.searchParams.get("draft") || "agent_storyboard_neighborfix_20260623_1606");
