const stepButtons = [...document.querySelectorAll(".step")];
const configLinkButtons = [...document.querySelectorAll(".config-link")];
const views = [...document.querySelectorAll(".view")];
const sourceCopy = document.querySelector("#sourceCopy");
const sourceCounter = document.querySelector("#sourceCounter");
const revisedCopy = document.querySelector("#revisedCopy");
const rewriteButton = document.querySelector("#rewriteCopy");
const rewriteStatus = document.querySelector("#rewriteStatus");
const structureStatus = document.querySelector("#structureStatus");
const videoStructure = document.querySelector("#videoStructure");
const nextStepButton = document.querySelector("#nextStep");
const materialReviewBoard = document.querySelector("#materialReviewBoard");
const materialReviewStatus = document.querySelector("#materialReviewStatus");
const captureNeededAssetsButton = document.querySelector("#captureNeededAssets");
const confirmButton = document.querySelector("#confirmSourceCopy");
const importResult = document.querySelector("#importResult");
const importResultText = document.querySelector("#importResultText");
const assetStrip = document.querySelector("#assetStrip");
const savePricingConfigButton = document.querySelector("#savePricingConfig");
const testAiConfigButton = document.querySelector("#testAiConfig");
const pricingStatus = document.querySelector("#pricingStatus");
const apiKeyStatus = document.querySelector("#apiKeyStatus");
const openaiApiKey = document.querySelector("#openaiApiKey");
const openaiBaseUrl = document.querySelector("#openaiBaseUrl");
const openaiModel = document.querySelector("#openaiModel");
const pricingCurrency = document.querySelector("#pricingCurrency");
const modelInputPrice = document.querySelector("#modelInputPrice");
const modelOutputPrice = document.querySelector("#modelOutputPrice");
const ttsPrice = document.querySelector("#ttsPrice");
const capturePrice = document.querySelector("#capturePrice");
const renderPrice = document.querySelector("#renderPrice");
const rewriteProvider = document.querySelector("#rewriteProvider");
const ttsProvider = document.querySelector("#ttsProvider");
const captureProvider = document.querySelector("#captureProvider");
const saveVoiceConfigButton = document.querySelector("#saveVoiceConfig");
const voiceConfigStatus = document.querySelector("#voiceConfigStatus");
const voiceTtsProvider = document.querySelector("#voiceTtsProvider");
const voiceProviderCards = [...document.querySelectorAll("[data-tts-provider-card]")];
const voiceVolcCluster = document.querySelector("#voiceVolcCluster");
const voiceVolcVoiceType = document.querySelector("#voiceVolcVoiceType");
const voiceVolcEncoding = document.querySelector("#voiceVolcEncoding");
const voiceVolcSampleRate = document.querySelector("#voiceVolcSampleRate");
const voiceVolcSpeed = document.querySelector("#voiceVolcSpeed");
const voiceVolcVolume = document.querySelector("#voiceVolcVolume");
const voiceVolcPitch = document.querySelector("#voiceVolcPitch");
const voiceVolcOperation = document.querySelector("#voiceVolcOperation");
const voiceMinimaxModel = document.querySelector("#voiceMinimaxModel");
const voiceMinimaxVoiceId = document.querySelector("#voiceMinimaxVoiceId");
const voiceMinimaxFormat = document.querySelector("#voiceMinimaxFormat");
const voiceMinimaxSampleRate = document.querySelector("#voiceMinimaxSampleRate");
const voiceMinimaxSpeed = document.querySelector("#voiceMinimaxSpeed");
const voiceMinimaxVolume = document.querySelector("#voiceMinimaxVolume");
const voiceMinimaxPitch = document.querySelector("#voiceMinimaxPitch");
const voiceMinimaxEmotion = document.querySelector("#voiceMinimaxEmotion");
const voiceMinimaxSubtitle = document.querySelector("#voiceMinimaxSubtitle");
const generateVideoButton = document.querySelector("#generateVideo");
const videoGenerationStatus = document.querySelector("#videoGenerationStatus");
const videoOutputStatus = document.querySelector("#videoOutputStatus");
const saveTtsApiConfigButton = document.querySelector("#saveTtsApiConfig");
const ttsApiStatus = document.querySelector("#ttsApiStatus");
const minimaxKeyStatus = document.querySelector("#minimaxKeyStatus");
const minimaxApiKey = document.querySelector("#minimaxApiKey");
const minimaxGroupId = document.querySelector("#minimaxGroupId");
const minimaxEndpoint = document.querySelector("#minimaxEndpoint");
const ttsApiMinimaxVoiceId = document.querySelector("#ttsApiMinimaxVoiceId");
const volcKeyStatus = document.querySelector("#volcKeyStatus");
const volcAccessToken = document.querySelector("#volcAccessToken");
const volcAppId = document.querySelector("#volcAppId");
const volcEndpoint = document.querySelector("#volcEndpoint");
const ttsApiVolcVoiceType = document.querySelector("#ttsApiVolcVoiceType");
const ttsApiVolcCluster = document.querySelector("#ttsApiVolcCluster");
const saveStylePresetButton = document.querySelector("#saveStylePreset");
const styleStatus = document.querySelector("#styleStatus");
const stylePresetList = document.querySelector("#stylePresetList");
const styleSelector = document.querySelector("#styleSelector");
const stylePickerHint = document.querySelector("#stylePickerHint");
const openStyleLibraryButton = document.querySelector("#openStyleLibrary");
const videoStyleSelector = document.querySelector("#videoStyleSelector");
const videoStyleHint = document.querySelector("#videoStyleHint");
const openVideoStyleLibraryButton = document.querySelector("#openVideoStyleLibrary");
const planStoryboardButton = document.querySelector("#planStoryboard");
const checkStoryboardButton = document.querySelector("#checkStoryboard");
const storyboardStatus = document.querySelector("#storyboardStatus");
const storyboardCards = document.querySelector("#storyboardCards");
const generateJianyingDraftButton = document.querySelector("#generateJianyingDraft");
const draftStatus = document.querySelector("#draftStatus");
const refreshJianyingPresetsButton = document.querySelector("#refreshJianyingPresets");
const presetStatus = document.querySelector("#presetStatus");
const presetGrid = document.querySelector("#presetGrid");
const templateLightbox = document.querySelector("#templateLightbox");
const templateLightboxImage = document.querySelector("#templateLightboxImage");
const templateLightboxTitle = document.querySelector("#templateLightboxTitle");
const templateLightboxDetail = document.querySelector("#templateLightboxDetail");
const templateLightboxOpen = document.querySelector("#templateLightboxOpen");
const templateLightboxClose = document.querySelector("#templateLightboxClose");
const styleBackgroundPreview = document.querySelector("#styleBackgroundPreview");
const styleFields = {
  id: document.querySelector("#styleId"),
  name: document.querySelector("#styleName"),
  copy_source: document.querySelector("#styleCopySource"),
  copy_prompt: document.querySelector("#styleCopyPrompt"),
  negative_prompt: document.querySelector("#styleNegativePrompt"),
  visual_name: document.querySelector("#styleVisualName"),
  visual_source_project: document.querySelector("#styleVisualSourceProject"),
  visual_remotion_composition: document.querySelector("#styleRemotionComposition"),
  visual_reference_video: document.querySelector("#styleVisualReferenceVideo"),
  visual_reference_frame: document.querySelector("#styleVisualReferenceFrame"),
  background_image: document.querySelector("#styleBackground"),
  background_recipe: document.querySelector("#styleBackgroundRecipe"),
  visual_canvas: document.querySelector("#styleVisualCanvas"),
  visual_palette: document.querySelector("#styleVisualPalette"),
  visual_typography: document.querySelector("#styleVisualTypography"),
  visual_layout: document.querySelector("#styleVisualLayout"),
  visual_material_rules: document.querySelector("#styleVisualMaterialRules"),
  visual_motion: document.querySelector("#styleVisualMotion"),
  visual_subtitle_rules: document.querySelector("#styleVisualSubtitleRules"),
  visual_prompt: document.querySelector("#styleVisualPrompt"),
  visual_negative_prompt: document.querySelector("#styleVisualNegativePrompt"),
  character_image: document.querySelector("#styleCharacter"),
  logo_image: document.querySelector("#styleLogo"),
  bgm_file: document.querySelector("#styleBgm"),
  sfx_dir: document.querySelector("#styleSfxDir"),
  bgm_mood: document.querySelector("#styleBgmMood"),
  template_bias: document.querySelector("#styleTemplateBias"),
  watermark: document.querySelector("#styleWatermark"),
};

let styleLibrary = { active_style_id: "", styles: [] };
let latestImportContext = null;
let latestMaterialRequirements = [];
let latestRewriteRoot = "";
let latestRewriteId = "";
let latestStoryboardPath = "";
let templateLightboxTrigger = null;
let rewriteRequestSerial = 0;
let latestWorkbenchConfig = {};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const splitParagraphs = (text) =>
  String(text || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

const compactText = (value, max = 160) => {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
};

const safeClassToken = (value) => String(value || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");

const uniqueList = (values) => [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];

const statusLabels = {
  matched: "已匹配",
  captured: "已抓取",
  pending_capture: "待补截图",
  pending_manual_capture: "待人工上传",
  pending_user_upload: "待上传",
  uploaded: "已上传",
  needs_review: "待复核",
  needs_real_page_capture: "需真实页面",
  needs_metric_source: "缺指标来源",
  needs_feishu_asset: "需飞书原图",
  weak_evidence: "证据偏弱",
  fallback_available: "可降级",
  blocked: "阻塞",
  failed: "失败",
};

const sourceLabels = {
  feishu_inline_image: "飞书原图",
  chrome_capture: "公开网页截图",
  local_browser_capture: "已抓网页截图",
  manual_upload: "员工上传",
  local_library: "本地素材库",
  generated: "生成示意图",
  missing: "待补素材",
};

const materialTypeLabels = {
  existing_image: "现有图片",
  screenshot_needed: "截图",
  generated_visual: "示意图",
  local_asset: "本地素材",
  supporting_asset: "辅助素材",
};

const privacyLabels = {
  public: "公开信息",
  contains_account: "含账号信息",
  contains_private_data: "含隐私信息",
  simulated: "模拟素材",
};

const readableStatus = (status) => statusLabels[status] || status || "待处理";
const readableSource = (item) => sourceLabels[item.acquisition_source] || sourceLabels[item.source] || item.acquisition_source || item.source || "待定";
const readableMaterialType = (item) => materialTypeLabels[item.material_type] || item.material_type || "素材";
const readablePrivacy = (item) => privacyLabels[item.privacy_level] || item.privacy_level || "未标记";

const requiredVisibleText = (item) => {
  const spec = item.capture_spec || {};
  const visibleTerms = uniqueList([
    ...(Array.isArray(spec.must_visible) ? spec.must_visible : []),
    ...(Array.isArray(spec.required_visible_text) ? spec.required_visible_text : []),
    ...(Array.isArray(item.must_visible) ? item.must_visible : []),
    ...(Array.isArray(item.required_visible_text) ? item.required_visible_text : []),
    typeof item.required_visible_text === "string" ? item.required_visible_text : "",
  ]);
  return visibleTerms.length ? visibleTerms.join(" / ") : compactText(item.query || item.purpose || "能清楚证明这段文案里的关键信息", 120);
};

const employeeActionText = (item) => {
  const status = String(item.status || "");
  if (status === "matched") return "已由飞书原图覆盖，员工只需要确认是否对应这段文案。";
  if (status === "captured") return "已抓到截图，员工只需要复核画面是否清楚。";
  if (status === "uploaded") return "已上传素材，下一步检查它是否真的对应这段文案。";
  if (item.acquisition_source === "generated") return "不需要上传实拍素材，后续由画面规划生成示意画面。";
  if (item.acquisition_source === "feishu_inline_image") return "从飞书原图中确认或补传更清晰版本。";
  if (item.acquisition_source === "chrome_capture" || item.capture_method === "web_screenshot") return "上传能证明该文案的网页截图；也可以先用自动抓图补齐。";
  return "上传一份与这段文案直接对应的素材。";
};

const materialReviewNote = (item) =>
  item.capture_review_reason ||
  item.reject_reason ||
  item.next_action ||
  item.capture_next_action ||
  item.fallback_plan ||
  "不匹配时退回重传，或把文案表达降级。";

const materialPreviewMarkup = (item, alt = "素材预览") => {
  if (!item.local_url) return "";
  const url = escapeHtml(item.local_url);
  const label = escapeHtml(alt);
  if (String(item.mime || "").startsWith("video/")) {
    return `<video class="material-review-thumb" src="${url}" controls muted playsinline aria-label="${label}"></video>`;
  }
  return `<img class="material-review-thumb" src="${url}" alt="${label}" />`;
};

const setFieldValue = (field, value) => {
  if (!field || value === undefined || value === null) return;
  field.value = value;
};

const textFieldValue = (...fields) => {
  const found = fields.find((field) => field && String(field.value || "").trim());
  return found ? String(found.value || "").trim() : "";
};

const bindMirroredTextFields = (left, right) => {
  if (!left || !right) return;
  let syncing = false;
  const sync = (from, to) => {
    if (syncing) return;
    syncing = true;
    to.value = from.value;
    syncing = false;
  };
  left.addEventListener("input", () => sync(left, right));
  right.addEventListener("input", () => sync(right, left));
};

const numberFieldValue = (field) => Number(field?.value || 0);
const numberFieldValueOr = (field, fallback) => (field ? Number(field.value || 0) : fallback);
const checkedFieldValue = (field) => Boolean(field?.checked);
const supportedTtsProviders = new Set(["volcengine", "minimax"]);
const normalizeTtsProvider = (provider) => (supportedTtsProviders.has(String(provider || "")) ? String(provider) : "volcengine");

const styleSelectorFields = () => [styleSelector, videoStyleSelector].filter(Boolean);

const activeStyleId = () =>
  styleSelectorFields()
    .map((field) => field.value)
    .find(Boolean) ||
  styleLibrary.active_style_id ||
  styleFields.id?.value?.trim() ||
  "qian17_dense";

const syncTtsProviderFields = (provider) => {
  const nextProvider = normalizeTtsProvider(provider);
  [ttsProvider, voiceTtsProvider].forEach((field) => {
    if (field) field.value = nextProvider;
  });
  voiceProviderCards.forEach((card) => {
    card.hidden = card.dataset.ttsProviderCard !== nextProvider;
  });
  return nextProvider;
};

const showView = (viewId) => {
  stepButtons.forEach((button) => button.classList.toggle("is-active", button.dataset.view === viewId));
  configLinkButtons.forEach((button) => button.classList.toggle("is-active", button.dataset.view === viewId));
  views.forEach((view) => view.classList.toggle("is-active", view.id === `view-${viewId}`));
  if (nextStepButton) {
    const isStepView = stepButtons.some((button) => button.dataset.view === viewId);
    nextStepButton.hidden = !isStepView;
    nextStepButton.textContent = viewId === "video" ? "生成视频" : "下一步";
  }
};

const setFeishuStatus = (title, detail) => {
  const preview = document.querySelector("#feishuPreview");
  const status = document.querySelector("#feishuStatus");
  const help = document.querySelector("#feishuHelp");
  if (preview) preview.hidden = false;
  if (status) status.textContent = title;
  if (help) help.textContent = detail;
};

const setConfirmReady = (ready) => {
  if (!confirmButton) return;
  confirmButton.disabled = !ready;
  confirmButton.textContent = ready ? "确认导入的飞书原文" : "等待飞书正文导入";
};

const updateSourceAnalysis = () => {
  if (!sourceCopy || !sourceCounter) return;
  sourceCounter.textContent = `${splitParagraphs(sourceCopy.value).length} 段`;
};

const renderImportResult = (result) => {
  if (!importResult || !importResultText || !assetStrip) return;
  const stats = result.stats || {};
  importResult.hidden = false;
  importResultText.textContent = `导入记录 ${result.import_id}：正文 ${result.paragraphCount || 0} 段，图片 ${stats.downloaded_count || 0}/${stats.image_count || 0} 张。`;
  assetStrip.innerHTML = (result.assets || [])
    .map((asset) =>
      asset.local_url
        ? `<figure><img src="${escapeHtml(asset.local_url)}" alt="${escapeHtml(asset.alt || asset.asset_id || "飞书图片")}" /><figcaption>${escapeHtml(asset.asset_id || "")}</figcaption></figure>`
        : "",
    )
    .join("");
};

const renderVideoStructure = (segments = []) => {
  if (!videoStructure || !structureStatus) return;
  if (!segments.length) {
    structureStatus.textContent = "无结构";
    videoStructure.innerHTML = `<article class="structure-card is-empty"><strong>没有结构化段落</strong><p>模型返回为空或改写失败。</p></article>`;
    return;
  }
  structureStatus.textContent = `${segments.length} 条`;
  videoStructure.innerHTML = segments
    .map((segment) => {
      const screenText = Array.isArray(segment.screen_text) ? segment.screen_text.join(" / ") : segment.screen_text || "";
      const slots = Array.isArray(segment.material_slots) ? segment.material_slots : [];
      return `
        <article class="structure-card">
          <strong>${escapeHtml(segment.title || `段落 ${segment.order || ""}`)}</strong>
          <p>${escapeHtml(String(segment.voice_text || "").slice(0, 150))}</p>
          <div class="material-review-tags">
            <span>${escapeHtml(segment.section_role || "body")}</span>
            <span>${escapeHtml(segment.claim_type || "non_claim")}</span>
            <span>大字：${escapeHtml(screenText || "待定")}</span>
            <span>重点：${escapeHtml(segment.highlight_text || "待定")}</span>
          </div>
          <small>素材位：${escapeHtml(slots.map((slot) => slot.asset_id || slot.role || slot.query).filter(Boolean).join(" / ") || "无")}</small>
        </article>
      `;
    })
    .join("");
};

const renderMaterialReview = (requirements = [], segments = []) => {
  if (!materialReviewBoard || !materialReviewStatus) return;
  const feishuAssets = Array.isArray(latestImportContext?.assets) ? latestImportContext.assets : [];
  const explicit = Array.isArray(requirements) ? requirements : [];
  const fallback = (Array.isArray(segments) ? segments : []).flatMap((segment) =>
    (Array.isArray(segment.material_slots) ? segment.material_slots : []).map((slot, index) => ({
      ...slot,
      task_id: slot.task_id || `mat_${segment.order || 0}_${index + 1}`,
      segment_id: segment.segment_id,
      segment_order: segment.order,
      insert_after: slot.insert_after || segment.voice_text,
    })),
  );
  const items = explicit.length ? explicit : fallback;
  latestMaterialRequirements = items;

  if (!items.length && !feishuAssets.length) {
    materialReviewStatus.textContent = "还没有素材任务。先完成文案改写，系统会按文案片段拆出员工要交付的素材。";
    materialReviewBoard.innerHTML = "";
    return;
  }

  const covered = items.filter((item) => ["matched", "captured", "uploaded"].includes(item.status)).length;
  const pending = items.filter((item) => !["matched", "captured", "uploaded", "fallback_available"].includes(item.status) && item.required_for_video !== false).length;
  const captured = items.filter((item) => item.status === "captured").length;
  const uploaded = items.filter((item) => item.status === "uploaded").length;
  materialReviewStatus.textContent = `员工素材任务 ${items.length} 条，已覆盖 ${covered} 条，已上传 ${uploaded} 条，已抓截图 ${captured} 条，待员工补齐/复核 ${pending} 条。`;

  const groupMap = new Map();
  const groupKeyFor = (item) => item.segment_id || `order_${item.segment_order || 0}` || item.task_id;
  (Array.isArray(segments) ? segments : []).forEach((segment, index) => {
    const key = segment.segment_id || `order_${segment.order || index + 1}`;
    groupMap.set(key, {
      key,
      order: segment.order || index + 1,
      title: segment.title || `文案片段 ${segment.order || index + 1}`,
      voice_text: segment.voice_text || "",
      screen_text: Array.isArray(segment.screen_text) ? segment.screen_text.join(" / ") : segment.screen_text || "",
      tasks: [],
    });
  });
  items.forEach((item, index) => {
    const key = groupKeyFor(item) || `task_${index}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        order: item.segment_order || index + 1,
        title: `文案片段 ${item.segment_order || index + 1}`,
        voice_text: item.insert_after || "",
        screen_text: "",
        tasks: [],
      });
    }
    groupMap.get(key).tasks.push(item);
  });

  const feishuCards = feishuAssets.map((asset, index) => `
    <article class="material-source-card material-status-matched">
      <div class="material-review-top"><span>F${String(index + 1).padStart(2, "0")}</span><strong>飞书原图</strong><em>已保留</em></div>
      ${asset.local_url ? `<img class="material-review-thumb" src="${escapeHtml(asset.local_url)}" alt="${escapeHtml(asset.asset_id || "飞书图片")}" />` : ""}
      <p>${escapeHtml(compactText(asset.caption || asset.alt || asset.asset_id || "飞书内嵌图片", 90))}</p>
    </article>
  `);
  const feishuPool = feishuCards.length
    ? `<section class="material-source-assets">
        <div class="material-pool-head"><strong>飞书原图池</strong><span>${feishuAssets.length} 张已保留，可绑定到对应文案任务</span></div>
        <div class="material-source-grid">${feishuCards.join("")}</div>
      </section>`
    : "";
  const taskCard = (item, index) => `
    <article class="material-task-card material-status-${escapeHtml(safeClassToken(item.status || "pending_capture"))}" data-task-id="${escapeHtml(item.task_id || "")}">
      <div class="material-task-head">
        <span>${escapeHtml(item.task_id || `M${String(index + 1).padStart(2, "0")}`)}</span>
        <strong>${escapeHtml(readableMaterialType(item))}</strong>
        <em>${escapeHtml(readableStatus(item.status || "pending_capture"))}</em>
      </div>
      ${materialPreviewMarkup(item, item.asset_id || "素材截图")}
      <p class="material-task-goal">${escapeHtml(item.purpose || item.query || item.role || "待补素材用途")}</p>
      <div class="material-upload-box">
        <label class="material-upload-control">
          <input class="material-upload-input" type="file" data-task-id="${escapeHtml(item.task_id || "")}" accept="image/*,video/*,.pdf" />
          <span>${item.local_url ? "重新上传素材" : "上传素材"}</span>
        </label>
        <small class="material-upload-status">${escapeHtml(item.upload_original_name || item.source_url || "选择图片、截图、视频或 PDF，选中后会自动上传并绑定到这条文案。")}</small>
      </div>
      <dl class="material-task-spec">
        <div><dt>员工动作</dt><dd>${escapeHtml(employeeActionText(item))}</dd></div>
        <div><dt>必须看见</dt><dd>${escapeHtml(requiredVisibleText(item))}</dd></div>
        <div><dt>建议来源</dt><dd>${escapeHtml(readableSource(item))}</dd></div>
        <div><dt>隐私标记</dt><dd>${escapeHtml(readablePrivacy(item))}</dd></div>
        <div><dt>素材命名</dt><dd>${escapeHtml(item.task_id || `段落${item.segment_order || ""}_素材${index + 1}`)}</dd></div>
        <div><dt>不通过处理</dt><dd>${escapeHtml(materialReviewNote(item))}</dd></div>
      </dl>
    </article>
  `;
  const segmentCards = [...groupMap.values()]
    .sort((a, b) => Number(a.order || 0) - Number(b.order || 0))
    .map((group) => `
      <article class="material-segment-card">
        <header class="material-segment-head">
          <span>S${String(group.order || 0).padStart(2, "0")}</span>
          <div>
            <strong>${escapeHtml(group.title)}</strong>
            <p>${escapeHtml(compactText(group.voice_text || "这段文案暂未返回口播文本。", 180))}</p>
            ${group.screen_text ? `<small>屏幕大字：${escapeHtml(compactText(group.screen_text, 100))}</small>` : ""}
          </div>
        </header>
        ${
          group.tasks.length
            ? `<div class="material-task-list">${group.tasks.map(taskCard).join("")}</div>`
            : `<div class="material-no-task">本段暂不需要员工上传素材，画面规划可使用文字或模板完成。</div>`
        }
      </article>
    `);
  materialReviewBoard.innerHTML = [feishuPool, ...segmentCards].join("");
};

const uploadMaterialForTask = async (input) => {
  const file = input?.files?.[0];
  const taskId = input?.dataset?.taskId || "";
  if (!file || !taskId) return;
  const card = input.closest(".material-task-card");
  const status = card?.querySelector(".material-upload-status");
  const label = card?.querySelector(".material-upload-control span");
  const originalLabel = label?.textContent || "上传素材";
  if (status) status.textContent = `正在上传：${file.name}`;
  if (label) label.textContent = "上传中";
  input.disabled = true;
  try {
    const url = new URL("/api/upload-material", window.location.origin);
    url.searchParams.set("task_id", taskId);
    if (latestRewriteRoot) url.searchParams.set("rewrite_root", latestRewriteRoot);
    if (latestRewriteId) url.searchParams.set("rewrite_id", latestRewriteId);
    url.searchParams.set("filename", file.name);
    url.searchParams.set("mime", file.type || "application/octet-stream");
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
    });
    const result = await response.json();
    if (!result.ok) throw new Error(result.message || "素材上传失败。");
    latestRewriteRoot = result.paths?.rewrite_root || latestRewriteRoot;
    latestRewriteId = result.rewrite_id || latestRewriteId;
    renderMaterialReview(result.material_requirements || latestMaterialRequirements, result.segments || []);
    materialReviewStatus.textContent = result.message || "素材已上传并绑定到当前任务。";
  } catch (error) {
    if (status) status.textContent = error instanceof Error ? error.message : "素材上传失败。";
    if (label) label.textContent = originalLabel;
  } finally {
    input.disabled = false;
    input.value = "";
  }
};

const openTemplatePreview = (card) => {
  if (!card || !templateLightbox || !templateLightboxImage) return;
  const image = card.querySelector("img");
  const rawSrc = card.dataset.fullSrc || image?.getAttribute("src") || "";
  if (!rawSrc) return;
  templateLightboxTrigger = card;
  templateLightbox.hidden = false;
  document.body.classList.add("has-lightbox");
  templateLightboxImage.src = rawSrc;
  if (templateLightboxTitle) templateLightboxTitle.textContent = card.dataset.title || card.querySelector("strong")?.textContent || "剪映预设";
  if (templateLightboxDetail) templateLightboxDetail.textContent = card.dataset.detail || "";
  if (templateLightboxOpen) templateLightboxOpen.href = new URL(rawSrc, window.location.href).href;
};

const closeTemplatePreview = () => {
  if (!templateLightbox) return;
  templateLightbox.hidden = true;
  document.body.classList.remove("has-lightbox");
  templateLightboxImage?.removeAttribute("src");
  templateLightboxTrigger?.focus?.();
  templateLightboxTrigger = null;
};

const renderPresetCatalog = (catalog) => {
  if (!presetGrid || !presetStatus) return;
  const textPresets = (catalog.text_presets || []).slice(0, 10);
  const combos = (catalog.combination_presets || []).filter((item) => item.enabled).slice(0, 30);
  presetStatus.textContent = `文本花字 ${catalog.stats?.text_presets || textPresets.length} 个，组合预设 ${catalog.stats?.combination_presets || 0} 个，已启用 ${catalog.stats?.enabled_combination_presets || combos.length} 个。`;
  presetGrid.innerHTML = [...textPresets, ...combos]
    .map((item) => `
      <article class="template-preview-card" data-full-src="${escapeHtml(item.cover_url || "")}" data-title="${escapeHtml(item.name)}" data-detail="${escapeHtml(`${item.kind} / ${item.role || ""}`)}">
        ${item.cover_url ? `<img src="${escapeHtml(item.cover_url)}" alt="${escapeHtml(item.name)}" loading="lazy" />` : `<div class="thumb rule-shot"></div>`}
        <strong>${escapeHtml(item.name)}</strong>
        <span>${escapeHtml(item.kind)} · ${escapeHtml(item.role || "general")} · ${item.enabled === false ? "未启用" : "可用"}</span>
      </article>
    `)
    .join("");
  presetGrid.querySelectorAll(".template-preview-card").forEach((card) => card.addEventListener("click", () => openTemplatePreview(card)));
};

const loadJianyingPresets = async (refresh = false) => {
  if (presetStatus) presetStatus.textContent = refresh ? "正在刷新剪映预设索引..." : "正在读取剪映预设...";
  const response = await fetch(`/api/jianying-presets${refresh ? "?refresh=1" : ""}`, { method: refresh ? "POST" : "GET" });
  const result = await response.json();
  if (!result.ok) throw new Error(result.message || "剪映预设读取失败。");
  renderPresetCatalog(result);
  return result;
};

const renderStoryboardCards = (storyboard) => {
  if (!storyboardCards || !storyboardStatus) return;
  latestStoryboardPath = storyboard.output || latestStoryboardPath;
  const cards = Array.isArray(storyboard.cards) ? storyboard.cards : [];
  storyboardStatus.textContent = `已生成 ${cards.length} 张分镜，总时长 ${storyboard.duration || 0}s${storyboard.truncated ? "，已按 30 秒截断" : ""}。`;
  storyboardCards.innerHTML = cards
    .map((card) => `
      <article class="structure-card">
        <strong>${escapeHtml(card.order)}. ${escapeHtml(card.screen_text || card.visual_type)}</strong>
        <p>${escapeHtml(String(card.voice_text || "").slice(0, 160))}</p>
        <div class="material-review-tags">
          <span>${escapeHtml(card.scene_role)}</span>
          <span>${escapeHtml(card.visual_type)}</span>
          <span>${escapeHtml(card.timing?.start)}-${escapeHtml(card.timing?.end)}s</span>
          <span>持有≥${escapeHtml(card.timing?.min_readable_hold)}s</span>
        </div>
        <small>预设：${escapeHtml(card.preset_ref?.combination_name || card.preset_ref?.text_preset_name || "待选")}</small>
        <small>素材：${escapeHtml(card.primary_asset?.asset_id || card.primary_asset?.purpose || "无主素材")}</small>
        <small>音效：${escapeHtml(card.sfx_ref?.name || "无")}</small>
      </article>
    `)
    .join("");
};

const loadWorkbenchConfig = async () => {
  if (!pricingStatus) return;
  try {
    const response = await fetch("/api/workbench-config");
    const result = await response.json();
    if (!result.ok) {
      pricingStatus.textContent = result.message || "配置读取失败。";
      return;
    }
    latestWorkbenchConfig = result;
    const ai = result.ai || {};
    const pricing = result.pricing || {};
    const providers = result.providers || {};
    const tts = result.tts || {};
    const volc = tts.volcengine || {};
    const minimax = tts.minimax || {};
    const credentials = result.tts_credentials || {};
    apiKeyStatus.textContent = ai.api_key_configured ? `已配置 ${ai.api_key_masked || ""}` : "未配置";
    if (minimaxKeyStatus) minimaxKeyStatus.textContent = credentials.minimax?.api_key_configured ? `已配置 ${credentials.minimax.api_key_masked || ""}` : "未配置";
    if (volcKeyStatus) volcKeyStatus.textContent = credentials.volcengine?.access_token_configured ? `已配置 ${credentials.volcengine.access_token_masked || ""}` : "未配置";
    setFieldValue(openaiBaseUrl, ai.base_url || "https://api.openai.com/v1");
    setFieldValue(openaiModel, ai.model || "gpt-4.1");
    setFieldValue(pricingCurrency, pricing.currency || "CNY");
    setFieldValue(modelInputPrice, pricing.model_input_per_million ?? 0);
    setFieldValue(modelOutputPrice, pricing.model_output_per_million ?? 0);
    setFieldValue(ttsPrice, pricing.tts_per_10k_chars ?? 0);
    setFieldValue(capturePrice, pricing.image_capture_per_run ?? 0);
    setFieldValue(renderPrice, pricing.render_per_minute ?? 0);
    setFieldValue(rewriteProvider, providers.rewrite || "openai-compatible");
    syncTtsProviderFields(tts.active_provider || providers.tts || "volcengine");
    setFieldValue(captureProvider, providers.image_capture || "chrome");
    setFieldValue(voiceVolcCluster, volc.cluster || "volcano_tts");
    setFieldValue(voiceVolcVoiceType, volc.voice_type || "zh_female_shuangkuaisisi_moon_bigtts");
    setFieldValue(ttsApiVolcCluster, volc.cluster || "volcano_tts");
    setFieldValue(ttsApiVolcVoiceType, volc.voice_type || "zh_female_shuangkuaisisi_moon_bigtts");
    setFieldValue(voiceVolcEncoding, volc.encoding || "mp3");
    setFieldValue(voiceVolcSampleRate, volc.sample_rate ?? 24000);
    setFieldValue(voiceVolcSpeed, volc.speed_ratio ?? 1);
    setFieldValue(voiceVolcVolume, volc.volume_ratio ?? 1);
    setFieldValue(voiceVolcPitch, volc.pitch_ratio ?? 1);
    setFieldValue(voiceVolcOperation, volc.operation || "query");
    setFieldValue(volcAppId, volc.app_id || "");
    setFieldValue(volcEndpoint, volc.endpoint || "https://openspeech.bytedance.com/api/v1/tts");
    setFieldValue(voiceMinimaxModel, minimax.model || "speech-02-turbo");
    setFieldValue(voiceMinimaxVoiceId, minimax.voice_id || "male-qn-qingse");
    setFieldValue(voiceMinimaxFormat, minimax.format || "mp3");
    setFieldValue(voiceMinimaxSampleRate, minimax.sample_rate ?? 32000);
    setFieldValue(voiceMinimaxSpeed, minimax.speed ?? 1);
    setFieldValue(voiceMinimaxVolume, minimax.vol ?? 1);
    setFieldValue(voiceMinimaxPitch, minimax.pitch ?? 0);
    setFieldValue(voiceMinimaxEmotion, minimax.emotion || "neutral");
    if (voiceMinimaxSubtitle) voiceMinimaxSubtitle.checked = minimax.subtitle_enable !== false;
    setFieldValue(minimaxGroupId, minimax.group_id || "");
    setFieldValue(minimaxEndpoint, minimax.endpoint || "https://api.minimax.chat/v1/t2a_v2");
    setFieldValue(ttsApiMinimaxVoiceId, minimax.voice_id || "male-qn-qingse");
    pricingStatus.textContent = "配置已读取。";
    if (voiceConfigStatus) voiceConfigStatus.textContent = "语音配置已读取。";
    if (ttsApiStatus) ttsApiStatus.textContent = "TTS API 配置已读取。";
  } catch (error) {
    pricingStatus.textContent = error instanceof Error ? error.message : "配置读取异常。";
    if (voiceConfigStatus) voiceConfigStatus.textContent = error instanceof Error ? error.message : "配置读取异常。";
    if (ttsApiStatus) ttsApiStatus.textContent = error instanceof Error ? error.message : "配置读取异常。";
  }
};

const saveWorkbenchConfig = async (statusTarget = pricingStatus) => {
  if (statusTarget) statusTarget.textContent = "正在保存配置...";
  const activeTtsProvider = syncTtsProviderFields(voiceTtsProvider?.value || ttsProvider?.value || "volcengine");
  const response = await fetch("/api/workbench-config", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ai: {
        api_key: openaiApiKey?.value || "",
        base_url: openaiBaseUrl?.value || "",
        model: openaiModel?.value || "",
      },
      pricing: {
        currency: pricingCurrency?.value || "CNY",
        model_input_per_million: numberFieldValue(modelInputPrice),
        model_output_per_million: numberFieldValue(modelOutputPrice),
        tts_per_10k_chars: numberFieldValue(ttsPrice),
        image_capture_per_run: numberFieldValueOr(capturePrice, latestWorkbenchConfig.pricing?.image_capture_per_run ?? 0),
        render_per_minute: numberFieldValueOr(renderPrice, latestWorkbenchConfig.pricing?.render_per_minute ?? 0),
      },
      providers: {
        rewrite: rewriteProvider?.value || "openai-compatible",
        tts: activeTtsProvider,
        image_capture: captureProvider?.value || latestWorkbenchConfig.providers?.image_capture || "chrome",
      },
      tts: {
        active_provider: activeTtsProvider,
        volcengine: {
          access_token: volcAccessToken?.value || "",
          endpoint: volcEndpoint?.value || "",
          app_id: volcAppId?.value || "",
          cluster: textFieldValue(voiceVolcCluster, ttsApiVolcCluster),
          voice_type: textFieldValue(voiceVolcVoiceType, ttsApiVolcVoiceType),
          encoding: voiceVolcEncoding?.value || "mp3",
          sample_rate: numberFieldValue(voiceVolcSampleRate),
          speed_ratio: numberFieldValue(voiceVolcSpeed),
          volume_ratio: numberFieldValue(voiceVolcVolume),
          pitch_ratio: numberFieldValue(voiceVolcPitch),
          operation: voiceVolcOperation?.value || "query",
        },
        minimax: {
          api_key: minimaxApiKey?.value || "",
          endpoint: minimaxEndpoint?.value || "",
          group_id: minimaxGroupId?.value || "",
          model: voiceMinimaxModel?.value || "",
          voice_id: textFieldValue(voiceMinimaxVoiceId, ttsApiMinimaxVoiceId),
          format: voiceMinimaxFormat?.value || "mp3",
          sample_rate: numberFieldValue(voiceMinimaxSampleRate),
          speed: numberFieldValue(voiceMinimaxSpeed),
          vol: numberFieldValue(voiceMinimaxVolume),
          pitch: numberFieldValue(voiceMinimaxPitch),
          emotion: voiceMinimaxEmotion?.value || "",
          subtitle_enable: checkedFieldValue(voiceMinimaxSubtitle),
        },
      },
    }),
  });
  const result = await response.json();
  if (result.ok) {
    if (openaiApiKey) openaiApiKey.value = "";
    if (minimaxApiKey) minimaxApiKey.value = "";
    if (volcAccessToken) volcAccessToken.value = "";
    await loadWorkbenchConfig();
  }
  if (statusTarget) statusTarget.textContent = result.ok ? "配置已保存。" : result.message || "配置保存失败。";
};

const testAiConfig = async () => {
  if (!pricingStatus || !testAiConfigButton) return;
  testAiConfigButton.disabled = true;
  pricingStatus.textContent = "正在测试模型连接...";
  try {
    const response = await fetch("/api/test-ai-config", { method: "POST" });
    const result = await response.json();
    pricingStatus.textContent = result.ok
      ? `模型连接正常：${result.model || "当前模型"}，返回 ${result.sampleLength || 0} 字。`
      : `模型连接失败：${result.message || result.code || "未知错误"}`;
  } finally {
    testAiConfigButton.disabled = false;
  }
};

const slugifyStyleId = (value) =>
  String(value || "style").trim().toLowerCase().replace(/[^a-z0-9_\-\u4e00-\u9fa5]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "style";

const copyStyleForForm = (style = {}) => ({
  source: style.copy_style?.source || style.copy_prompt_source || "",
  prompt: style.copy_style?.prompt || style.copy_prompt || "",
  negative_prompt: style.copy_style?.negative_prompt || style.negative_prompt || "",
});

const visualStyleForForm = (style = {}) => ({
  name: style.visual_style?.name || style.visual_style_name || "",
  source_project: style.visual_style?.source_project || style.visual_source_project || "",
  remotion_composition: style.visual_style?.remotion_composition || style.remotion_composition || "",
  reference_video: style.visual_style?.reference_video || style.visual_reference_video || "",
  reference_frame: style.visual_style?.reference_frame || style.visual_reference_frame || "",
  background_image: style.visual_style?.background_image || style.background_image || "",
  background_recipe: style.visual_style?.background_recipe || style.background_recipe || "",
  canvas: style.visual_style?.canvas || style.visual_canvas || "",
  palette: style.visual_style?.palette || style.visual_palette || "",
  typography: style.visual_style?.typography || style.visual_typography || "",
  layout: style.visual_style?.layout || style.visual_layout || "",
  material_rules: style.visual_style?.material_rules || style.visual_material_rules || "",
  motion: style.visual_style?.motion || style.visual_motion || "",
  subtitle_rules: style.visual_style?.subtitle_rules || style.visual_subtitle_rules || "",
  prompt: style.visual_style?.prompt || style.visual_prompt || "",
  negative_prompt: style.visual_style?.negative_prompt || style.visual_negative_prompt || "",
});

const updateStyleBackgroundPreview = (src = "") => {
  if (!styleBackgroundPreview) return;
  if (!src.trim()) {
    styleBackgroundPreview.removeAttribute("src");
    styleBackgroundPreview.closest(".style-background-preview")?.classList.add("is-empty");
    return;
  }
  styleBackgroundPreview.src = src.trim();
  styleBackgroundPreview.closest(".style-background-preview")?.classList.remove("is-empty");
};

const fillStyleForm = (style) => {
  const next = style || styleLibrary.styles?.[0] || {};
  const copyStyle = copyStyleForForm(next);
  const visualStyle = visualStyleForForm(next);
  const formValues = {
    ...next,
    copy_source: copyStyle.source,
    copy_prompt: copyStyle.prompt,
    negative_prompt: copyStyle.negative_prompt,
    visual_name: visualStyle.name,
    visual_source_project: visualStyle.source_project,
    visual_remotion_composition: visualStyle.remotion_composition,
    visual_reference_video: visualStyle.reference_video,
    visual_reference_frame: visualStyle.reference_frame,
    background_image: visualStyle.background_image,
    background_recipe: visualStyle.background_recipe,
    visual_canvas: visualStyle.canvas,
    visual_palette: visualStyle.palette,
    visual_typography: visualStyle.typography,
    visual_layout: visualStyle.layout,
    visual_material_rules: visualStyle.material_rules,
    visual_motion: visualStyle.motion,
    visual_subtitle_rules: visualStyle.subtitle_rules,
    visual_prompt: visualStyle.prompt,
    visual_negative_prompt: visualStyle.negative_prompt,
  };
  Object.entries(styleFields).forEach(([key, field]) => setFieldValue(field, formValues[key] || ""));
  updateStyleBackgroundPreview(visualStyle.background_image);
};

const syncStyleSelector = () => {
  const selectors = styleSelectorFields();
  if (!selectors.length) return;
  const styles = styleLibrary.styles || [];
  if (!styles.length) {
    selectors.forEach((selector) => {
      selector.innerHTML = `<option value="qian17_dense">钱十七密集口播</option>`;
      selector.value = "qian17_dense";
    });
    if (stylePickerHint) stylePickerHint.textContent = "当前使用默认生成风格。";
    if (videoStyleHint) videoStyleHint.textContent = "当前使用默认视频风格。";
    return;
  }
  const activeId = styleLibrary.active_style_id || styles[0].id;
  const optionHtml = styles
    .map((style) => `<option value="${escapeHtml(style.id)}">${escapeHtml(style.name || style.id)}</option>`)
    .join("");
  const selectedId = styles.some((style) => style.id === activeId) ? activeId : styles[0].id;
  selectors.forEach((selector) => {
    selector.innerHTML = optionHtml;
    selector.value = selectedId;
  });
  const active = styles.find((style) => style.id === selectedId);
  const visualStyle = active ? visualStyleForForm(active) : {};
  if (stylePickerHint) {
    stylePickerHint.textContent = active ? `当前使用：${active.name || active.id}` : "当前文案会按选中的风格生成。";
  }
  if (videoStyleHint) {
    videoStyleHint.textContent = active ? `画面风格：${visualStyle.name || active.name || active.id}` : "视频画面会按选中的视觉风格生成。";
  }
};

const setActiveStyle = (styleId) => {
  const next = (styleLibrary.styles || []).find((style) => style.id === styleId) || styleLibrary.styles?.[0];
  if (!next) return;
  styleLibrary.active_style_id = next.id;
  fillStyleForm(next);
  syncStyleSelector();
  renderStyleList();
};

const renderStyleList = () => {
  if (!stylePresetList) return;
  stylePresetList.innerHTML = (styleLibrary.styles || [])
    .map((style) => {
      const copyStyle = copyStyleForForm(style);
      const visualStyle = visualStyleForForm(style);
      return `<button type="button" class="style-list-item${style.id === styleLibrary.active_style_id ? " is-active" : ""}" data-id="${escapeHtml(style.id)}"><strong>${escapeHtml(style.name)}</strong><span>文案：${escapeHtml(copyStyle.source ? "已接风格卡" : "本地提示词")}</span><span>画面：${escapeHtml(visualStyle.name || "未配置")}</span></button>`;
    })
    .join("");
  stylePresetList.querySelectorAll("button[data-id]").forEach((button) => {
    button.addEventListener("click", () => {
      setActiveStyle(button.dataset.id);
    });
  });
};

const loadStyleLibrary = async () => {
  if (!styleStatus) return;
  try {
    const response = await fetch("/api/style-library");
    const result = await response.json();
    if (!result.ok) {
      styleStatus.textContent = result.message || "风格库读取失败。";
      return;
    }
    styleLibrary = result;
    if (!styleLibrary.active_style_id && styleLibrary.styles?.[0]) styleLibrary.active_style_id = styleLibrary.styles[0].id;
    renderStyleList();
    fillStyleForm(result.styles.find((style) => style.id === result.active_style_id) || result.styles[0]);
    syncStyleSelector();
    styleStatus.textContent = `风格库已读取：${result.styles.length} 套风格。`;
  } catch (error) {
    styleStatus.textContent = error instanceof Error ? error.message : "风格库读取异常。";
  }
};

const saveStylePreset = async () => {
  if (!styleStatus) return;
  const name = styleFields.name?.value.trim() || "未命名风格";
  const copyStyle = {
    source: styleFields.copy_source?.value || "",
    prompt: styleFields.copy_prompt?.value || "",
    negative_prompt: styleFields.negative_prompt?.value || "",
  };
  const visualStyle = {
    name: styleFields.visual_name?.value || "",
    source_project: styleFields.visual_source_project?.value || "",
    remotion_composition: styleFields.visual_remotion_composition?.value || "",
    reference_video: styleFields.visual_reference_video?.value || "",
    reference_frame: styleFields.visual_reference_frame?.value || "",
    background_image: styleFields.background_image?.value || "",
    background_recipe: styleFields.background_recipe?.value || "",
    canvas: styleFields.visual_canvas?.value || "",
    palette: styleFields.visual_palette?.value || "",
    typography: styleFields.visual_typography?.value || "",
    layout: styleFields.visual_layout?.value || "",
    material_rules: styleFields.visual_material_rules?.value || "",
    motion: styleFields.visual_motion?.value || "",
    subtitle_rules: styleFields.visual_subtitle_rules?.value || "",
    prompt: styleFields.visual_prompt?.value || "",
    negative_prompt: styleFields.visual_negative_prompt?.value || "",
  };
  const style = {
    id: slugifyStyleId(styleFields.id?.value.trim() || name),
    name,
    copy_style: copyStyle,
    visual_style: visualStyle,
    copy_prompt: copyStyle.prompt,
    negative_prompt: copyStyle.negative_prompt,
    background_image: visualStyle.background_image,
    character_image: styleFields.character_image?.value || "",
    logo_image: styleFields.logo_image?.value || "",
    bgm_file: styleFields.bgm_file?.value || "",
    sfx_dir: styleFields.sfx_dir?.value || "",
    bgm_mood: styleFields.bgm_mood?.value || "light_push",
    template_bias: styleFields.template_bias?.value || "evidence_first",
    watermark: styleFields.watermark?.value || "off",
  };
  const response = await fetch("/api/style-library", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ style }),
  });
  const result = await response.json();
  if (result.ok) {
    styleLibrary = result;
    renderStyleList();
    fillStyleForm(result.styles.find((item) => item.id === result.active_style_id));
    syncStyleSelector();
    styleStatus.textContent = `风格已保存：${result.active_style_id}`;
  } else {
    styleStatus.textContent = result.message || "风格保存失败。";
  }
};

const startVideoGeneration = () => {
  const hasRewrite = Boolean(latestRewriteRoot || revisedCopy?.value.trim());
  if (!hasRewrite) {
    if (videoGenerationStatus) videoGenerationStatus.textContent = "请先完成文案生成，再进入视频生成。";
    if (videoOutputStatus) videoOutputStatus.textContent = "缺少文案结构，暂不能生成视频。";
    return;
  }
  const providerLabel = voiceTtsProvider?.selectedOptions?.[0]?.textContent || "当前语音";
  const active = (styleLibrary.styles || []).find((style) => style.id === activeStyleId());
  const visualStyle = active ? visualStyleForForm(active) : {};
  const videoStyleLabel = visualStyle.name || active?.name || activeStyleId();
  if (videoGenerationStatus) {
    videoGenerationStatus.textContent = `已进入视频生成步骤。当前文案、${providerLabel} 配置和「${videoStyleLabel}」视频风格会作为后续 Remotion 生成输入。`;
  }
  if (videoOutputStatus) {
    videoOutputStatus.textContent = "视频生成接口还未接入；下一步需要把文案结构、语音时间轴和素材插入规划接到 Remotion 渲染。";
  }
};

document.querySelector("#importFeishu")?.addEventListener("click", async () => {
  const url = document.querySelector("#feishuUrl")?.value.trim() || "";
  const link = document.querySelector("#openFeishuLink");
  const button = document.querySelector("#importFeishu");
  if (!url || !/^https?:\/\//i.test(url)) {
    setFeishuStatus("链接格式不正确", "请粘贴完整的飞书链接。");
    return;
  }
  if (link) link.href = url;
  if (button) {
    button.disabled = true;
    button.textContent = "读取中...";
  }
  setConfirmReady(false);
  setFeishuStatus("正在读取飞书正文", "正在通过本地后端抽取正文和图片。");
  try {
    const response = await fetch(`/api/import-feishu?url=${encodeURIComponent(url)}`);
    const result = await response.json();
    if (result.ok && result.text) {
      sourceCopy.value = result.text;
      sourceCopy.dataset.importedFromFeishu = "true";
      latestImportContext = result;
      renderImportResult(result);
      setConfirmReady(true);
      updateSourceAnalysis();
      setFeishuStatus("已读取并写入左侧原文", `已解析 ${result.paragraphCount || splitParagraphs(result.text).length} 段正文。`);
    } else {
      setFeishuStatus("无法自动读取飞书正文", `${result.message || "读取失败"} 左侧原文没有变化。`);
    }
  } catch (error) {
    setFeishuStatus("读取接口异常", error instanceof Error ? error.message : "未知错误");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "读取飞书并预览";
    }
  }
});

confirmButton?.addEventListener("click", () => {
  if (sourceCopy?.dataset.importedFromFeishu !== "true") {
    setFeishuStatus("不能确认", "飞书正文还没有成功导入。");
    return;
  }
  updateSourceAnalysis();
  setFeishuStatus("已确认导入的飞书原文", "下一步可进行模型改写。");
});

sourceCopy?.addEventListener("input", () => {
  sourceCopy.dataset.importedFromFeishu = "false";
  setConfirmReady(false);
  updateSourceAnalysis();
});

rewriteButton?.addEventListener("click", async () => {
  const text = sourceCopy?.value.trim() || "";
  if (!text) {
    rewriteStatus.textContent = "原文为空";
    return;
  }
  const serial = ++rewriteRequestSerial;
  rewriteButton.disabled = true;
  rewriteButton.textContent = "改写中";
  rewriteStatus.textContent = "改写中";
  try {
    const response = await fetch("/api/rewrite-copy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, style: activeStyleId(), import_id: latestImportContext?.import_id || "" }),
    });
    const result = await response.json();
    if (serial !== rewriteRequestSerial) return;
    if (!result.ok) {
      rewriteStatus.textContent = `改写失败：${result.code || "模型错误"}`;
      return;
    }
    revisedCopy.value = result.text || "";
    latestRewriteRoot = result.paths?.rewrite_root || "";
    latestRewriteId = result.rewrite_id || "";
    rewriteStatus.textContent = `模型改写 · ${result.model || "当前模型"} · ${result.paragraphCount || splitParagraphs(result.text).length} 段 · 结构 ${result.segments?.length || 0} 条`;
    renderVideoStructure(result.segments || []);
    renderMaterialReview(result.material_requirements || [], result.segments || []);
    showView("voice");
    if (voiceConfigStatus) {
      voiceConfigStatus.textContent = `已生成 ${result.segments?.length || 0} 条结构段。请确认本条视频使用 ${voiceTtsProvider?.selectedOptions?.[0]?.textContent || "当前"} 语音参数。`;
    }
  } catch (error) {
    rewriteStatus.textContent = error instanceof Error ? error.message : "接口异常";
  } finally {
    rewriteButton.disabled = false;
    rewriteButton.textContent = "改写";
  }
});

captureNeededAssetsButton?.addEventListener("click", async () => {
  captureNeededAssetsButton.disabled = true;
  captureNeededAssetsButton.textContent = "抓取中...";
  materialReviewStatus.textContent = "正在启动本地 Chrome 抓取公开截图...";
  try {
    const response = await fetch("/api/run-local-capture", { method: "POST" });
    const result = await response.json();
    if (result.ok) {
      latestRewriteId = result.rewrite_id || latestRewriteId;
      latestRewriteRoot = result.rewrite_root || latestRewriteRoot;
      renderMaterialReview(result.material_requirements, result.segments || []);
      materialReviewStatus.textContent = result.capture_root ? `${result.message} 截图目录：${result.capture_root}` : result.message || "截图完成。";
    } else {
      materialReviewStatus.textContent = result.message || "本地 Chrome 截图失败。";
    }
  } catch (error) {
    materialReviewStatus.textContent = error instanceof Error ? error.message : "截图异常";
  } finally {
    captureNeededAssetsButton.disabled = false;
    captureNeededAssetsButton.textContent = "自动抓公开截图";
  }
});

planStoryboardButton?.addEventListener("click", async () => {
  planStoryboardButton.disabled = true;
  storyboardStatus.textContent = "正在生成剪映分镜...";
  try {
    const response = await fetch("/api/plan-jianying-storyboard", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rewrite_root: latestRewriteRoot, max_duration: 30 }),
    });
    const result = await response.json();
    if (!result.ok) {
      storyboardStatus.textContent = result.message || "剪映分镜生成失败。";
      return;
    }
    renderStoryboardCards(result);
  } finally {
    planStoryboardButton.disabled = false;
  }
});

checkStoryboardButton?.addEventListener("click", async () => {
  if (!latestStoryboardPath) {
    storyboardStatus.textContent = "请先生成分镜。";
    return;
  }
  const response = await fetch("/api/check-jianying-storyboard", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ storyboard: latestStoryboardPath }),
  });
  const result = await response.json();
  storyboardStatus.textContent = result.ok
    ? `分镜检查通过：${result.cards} 张，warning ${result.warnings?.length || 0} 条。`
    : `分镜检查失败：error ${result.errors?.length || 0} 条，warning ${result.warnings?.length || 0} 条。`;
});

generateJianyingDraftButton?.addEventListener("click", async () => {
  if (!latestStoryboardPath) {
    draftStatus.textContent = "请先生成剪映分镜。";
    return;
  }
  generateJianyingDraftButton.disabled = true;
  draftStatus.textContent = "正在生成剪映草稿实验包...";
  try {
    const response = await fetch("/api/generate-jianying-draft", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ storyboard: latestStoryboardPath }),
    });
    const result = await response.json();
    draftStatus.textContent = result.ok
      ? `已生成：${result.draft_root}\n状态：${result.status}\n模板草稿：${result.copied_template_draft || "未复制"}`
      : result.message || "剪映草稿包生成失败。";
  } finally {
    generateJianyingDraftButton.disabled = false;
  }
});

const refreshPresets = async () => {
  try {
    await loadJianyingPresets(true);
  } catch (error) {
    if (presetStatus) presetStatus.textContent = error instanceof Error ? error.message : "剪映预设刷新失败。";
  }
};

refreshJianyingPresetsButton?.addEventListener("click", refreshPresets);
templateLightboxClose?.addEventListener("click", closeTemplatePreview);
templateLightbox?.addEventListener("click", (event) => {
  if (event.target === templateLightbox) closeTemplatePreview();
});
materialReviewBoard?.addEventListener("change", (event) => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.classList.contains("material-upload-input")) {
    uploadMaterialForTask(input);
  }
});

stepButtons.forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
configLinkButtons.forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
nextStepButton?.addEventListener("click", () => {
  const currentIndex = stepButtons.findIndex((button) => button.classList.contains("is-active"));
  if (currentIndex === stepButtons.length - 1) {
    startVideoGeneration();
    return;
  }
  const next = stepButtons[Math.min(currentIndex + 1, stepButtons.length - 1)];
  showView(next.dataset.view);
});
savePricingConfigButton?.addEventListener("click", () => saveWorkbenchConfig(pricingStatus));
saveVoiceConfigButton?.addEventListener("click", () => saveWorkbenchConfig(voiceConfigStatus));
saveTtsApiConfigButton?.addEventListener("click", () => saveWorkbenchConfig(ttsApiStatus));
generateVideoButton?.addEventListener("click", startVideoGeneration);
ttsProvider?.addEventListener("change", () => syncTtsProviderFields(ttsProvider.value));
voiceTtsProvider?.addEventListener("change", () => syncTtsProviderFields(voiceTtsProvider.value));
styleSelector?.addEventListener("change", () => setActiveStyle(styleSelector.value));
openStyleLibraryButton?.addEventListener("click", () => showView("styles"));
videoStyleSelector?.addEventListener("change", () => setActiveStyle(videoStyleSelector.value));
openVideoStyleLibraryButton?.addEventListener("click", () => showView("styles"));
testAiConfigButton?.addEventListener("click", testAiConfig);
saveStylePresetButton?.addEventListener("click", saveStylePreset);
styleFields.background_image?.addEventListener("input", () => updateStyleBackgroundPreview(styleFields.background_image.value));
bindMirroredTextFields(voiceVolcVoiceType, ttsApiVolcVoiceType);
bindMirroredTextFields(voiceVolcCluster, ttsApiVolcCluster);
bindMirroredTextFields(voiceMinimaxVoiceId, ttsApiMinimaxVoiceId);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeTemplatePreview();
});

setConfirmReady(false);
updateSourceAnalysis();
loadWorkbenchConfig();
loadStyleLibrary();
