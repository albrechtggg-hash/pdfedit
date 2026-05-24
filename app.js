// Initialize PDF.js Worker
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';

// Application State
const state = {
    originalPdfBytes: null,  // Original uploaded PDF bytes (Uint8Array)
    editedPdfBytes: null,    // Output edited PDF bytes (Uint8Array)
    originalPdfDoc: null,    // PDF.js Document object for original
    editedPdfDoc: null,      // PDF.js Document object for edited
    currentViewMode: 'original', // 'original' | 'edited'
    fileName: '',
    fileSize: 0,
    
    // UI selections
    mergePdfBytes: null,     // Selected secondary PDF to merge
    mergeFileName: '',
    selectedPageNum: 1,      // Target page for text addition
    clickedCoords: null,     // Track coordinate-based clicks on Canvas
    textPresetPosition: 'middle-center', // Selected preset position
    
    // Japanese Font Data
    japaneseFontBytes: null, // Holds IPAexGothic font arrayBuffer
};

// UI Element References
const elements = {
    // Dropzone & Imports
    dropzoneContainer: document.getElementById('dropzone-container'),
    pdfDropzone: document.getElementById('pdf-dropzone'),
    fileInput: document.getElementById('pdf-file-input'),
    fileInfoBar: document.getElementById('file-info-bar'),
    srcFileName: document.getElementById('src-file-name'),
    srcFileSize: document.getElementById('src-file-size'),
    removeFileBtn: document.getElementById('remove-file-btn'),
    
    // Editor UI
    editorSection: document.getElementById('editor-section'),
    tabBtns: document.querySelectorAll('.tab-btn'),
    tabPanes: document.querySelectorAll('.tab-pane'),
    
    // Text Tab
    textContent: document.getElementById('text-content'),
    textPage: document.getElementById('text-page'),
    textSize: document.getElementById('text-size'),
    textColor: document.getElementById('text-color'),
    colorHex: document.querySelector('.color-hex'),
    textPosRadios: document.getElementsByName('text-pos-type'),
    posPresetConfig: document.getElementById('pos-preset-config'),
    posCoordsConfig: document.getElementById('pos-coords-config'),
    presetBtns: document.querySelectorAll('.preset-btn'),
    textX: document.getElementById('text-x'),
    textY: document.getElementById('text-y'),
    
    // Pages Tab
    pagesRange: document.getElementById('pages-range'),
    pageCheckboxList: document.getElementById('page-checkbox-list'),
    
    // Merge Tab
    mergeDropzone: document.getElementById('merge-dropzone'),
    mergeFileInput: document.getElementById('merge-file-input'),
    mergeFileInfoBar: document.getElementById('merge-file-info-bar'),
    mergeFileName: document.getElementById('merge-file-name'),
    mergeFileSize: document.getElementById('merge-file-size'),
    removeMergeFileBtn: document.getElementById('remove-merge-file-btn'),
    
    // Action Controls
    resetBtn: document.getElementById('reset-changes-btn'),
    applyBtn: document.getElementById('apply-changes-btn'),
    
    // Previews & Viewport
    btnPreviewOriginal: document.getElementById('btn-preview-original'),
    btnPreviewEdited: document.getElementById('btn-preview-edited'),
    previewViewport: document.getElementById('preview-viewport'),
    welcomeScreen: document.getElementById('welcome-screen'),
    pdfRenderContainer: document.getElementById('pdf-render-container'),
    loadingOverlay: document.getElementById('loading-overlay'),
    loadingText: document.getElementById('loading-text'),
    
    // Footer & Output
    previewFooter: document.getElementById('preview-footer'),
    downloadBtn: document.getElementById('download-pdf-btn'),
    githubLink: document.getElementById('github-link'),
    
    // Japanese Font Upload UI
    fontFileInput: document.getElementById('font-file-input'),
    fontStatusBadge: document.getElementById('font-status-badge'),
};

// --- Setup Event Listeners ---
document.addEventListener('DOMContentLoaded', () => {
    setupDragAndDrop();
    setupTabInteractions();
    setupTextControls();
    setupMergeDropzone();
    setupActions();
    setupGitHubLink();
    setupFontUpload(); // Handle manual font selection
    loadJapaneseFont(); // Start loading Japanese font in background
});

// Update GitHub link to present folder path dynamically if possible
function setupGitHubLink() {
    // Basic fallback github, if user has specific remote, they can set it up
    elements.githubLink.addEventListener('click', (e) => {
        // Just standard prevent default if they want to click it directly.
        // It provides information that they can commit this to their Git.
    });
}

// Setup manual font upload handler
function setupFontUpload() {
    elements.fontFileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        
        showLoading('フォントファイルを読み込んでいます...');
        try {
            const arrayBuffer = await file.arrayBuffer();
            state.japaneseFontBytes = new Uint8Array(arrayBuffer);
            updateFontStatusUI(true, '手動読込済');
            console.log('Manual font loaded: ' + file.name);
        } catch (err) {
            console.error('手動フォント読込エラー:', err);
            alert('フォントファイルの読み込みに失敗しました。');
            updateFontStatusUI(false, '読込失敗');
        } finally {
            hideLoading();
        }
    });
}

// Update font status badge UI
function updateFontStatusUI(isLoaded, labelText) {
    const badge = elements.fontStatusBadge;
    if (isLoaded) {
        badge.textContent = labelText || '読込済';
        badge.classList.add('loaded');
    } else {
        badge.textContent = labelText || '未読込';
        badge.classList.remove('loaded');
    }
}

// Helper: fetch with timeout (prevents endless loading screen on network lock)
async function fetchWithTimeout(resource, options = {}) {
    const { timeout = 5000 } = options; // Default 5 seconds timeout
    
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    
    try {
        const response = await fetch(resource, {
            ...options,
            signal: controller.signal
        });
        clearTimeout(id);
        return response;
    } catch (error) {
        clearTimeout(id);
        throw error;
    }
}

// Background loading of Japanese TrueType Font
async function loadJapaneseFont() {
    if (state.japaneseFontBytes) return true; // Already loaded
    
    // Multiple CDN sources to prevent DNS/CORS blocks
    const sources = [
        'https://cdn.jsdelivr.net/npm/@chpiron/pdf-lib-japanese-fonts@1.0.0/fonts/IPAexGothic.ttf', // Primary: IPAex Gothic
        'https://fonts.gstatic.com/s/notosansjp/v52/-oxzgrpxgTSB6b3dPHur2uybce0.ttf' // Backup: Noto Sans JP from Google (High Speed)
    ];
    
    for (let i = 0; i < sources.length; i++) {
        const url = sources[i];
        console.log(`Downloading Japanese font from Source ${i + 1}: ${url}`);
        try {
            // Apply 5 seconds timeout per source to prevent freezing
            const response = await fetchWithTimeout(url, { timeout: 5000 });
            if (!response.ok) throw new Error(`HTTP status ${response.status}`);
            
            const arrayBuffer = await response.arrayBuffer();
            state.japaneseFontBytes = new Uint8Array(arrayBuffer);
            
            updateFontStatusUI(true, '自動読込済');
            console.log(`Japanese font loaded successfully from Source ${i + 1}.`);
            return true;
        } catch (err) {
            console.warn(`Source ${i + 1} failed to load:`, err.message);
            // Fall through to next source
        }
    }
    
    console.error('All Japanese font sources failed to load.');
    updateFontStatusUI(false, '読込失敗（手動推奨）');
    return false;
}

// --- File Import (Drag & Drop) ---
function setupDragAndDrop() {
    const dropzone = elements.pdfDropzone;
    const fileInput = elements.fileInput;
    
    // Drag events
    ['dragenter', 'dragover'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.add('dragover');
        }, false);
    });
    
    ['dragleave', 'drop'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.remove('dragover');
        }, false);
    });
    
    dropzone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files.length > 0) {
            handlePdfUpload(files[0]);
        }
    });
    
    fileInput.addEventListener('change', (e) => {
        const files = e.target.files;
        if (files.length > 0) {
            handlePdfUpload(files[0]);
        }
    });
    
    elements.removeFileBtn.addEventListener('click', () => {
        resetAppToInitial();
    });
}

// Parse uploaded PDF
async function handlePdfUpload(file) {
    if (file.type !== 'application/pdf' && !file.name.endsWith('.pdf')) {
        alert('PDFファイルを選択してください。');
        return;
    }
    
    showLoading('PDFファイルを読み込み中...');
    
    state.fileName = file.name;
    state.fileSize = (file.size / (1024 * 1024)).toFixed(2);
    
    try {
        const arrayBuffer = await file.arrayBuffer();
        state.originalPdfBytes = new Uint8Array(arrayBuffer);
        state.editedPdfBytes = null; // reset output
        
        // Load in PDF.js for rendering
        // Use .slice() to copy the buffer and avoid ownership transfer to Web Worker
        state.originalPdfDoc = await pdfjsLib.getDocument({ data: state.originalPdfBytes.slice() }).promise;
        state.editedPdfDoc = null;
        
        // Populate UI
        updateFileInfoUI();
        populatePageSelectors();
        
        // Render Original Previews
        state.currentViewMode = 'original';
        elements.btnPreviewOriginal.classList.add('active');
        elements.btnPreviewEdited.classList.remove('active');
        elements.btnPreviewEdited.classList.add('disabled');
        
        await renderPdfPreview(state.originalPdfDoc);
        
        // Enable Editor Section
        elements.editorSection.classList.remove('disabled');
        
    } catch (err) {
        console.error('PDF読み込みエラー:', err);
        alert('PDFファイルの読み込みに失敗しました。ファイルが破損している可能性があります。');
        resetAppToInitial();
    } finally {
        hideLoading();
    }
}

function updateFileInfoUI() {
    elements.pdfDropzone.classList.add('hidden');
    elements.fileInfoBar.classList.remove('hidden');
    elements.srcFileName.textContent = state.fileName;
    elements.srcFileSize.textContent = `${state.fileSize} MB`;
}

// Dynamically generate page checkboxes and dropdown options
function populatePageSelectors() {
    const numPages = state.originalPdfDoc.numPages;
    
    // 1. Text Page selector dropdown
    elements.textPage.innerHTML = '';
    for (let i = 1; i <= numPages; i++) {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `${i} ページ / 全 ${numPages} ページ`;
        elements.textPage.appendChild(opt);
    }
    state.selectedPageNum = 1;
    
    // 2. Page Organizing Checkbox List
    elements.pageCheckboxList.innerHTML = '';
    for (let i = 1; i <= numPages; i++) {
        const item = document.createElement('label');
        item.className = 'page-checkbox-item';
        
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = i;
        checkbox.checked = true;
        checkbox.id = `chk-page-${i}`;
        
        // Update pages range text field on checkbox change
        checkbox.addEventListener('change', () => {
            updatePagesRangeFromCheckboxes();
        });
        
        const text = document.createElement('span');
        text.textContent = `${i} ページ`;
        
        item.appendChild(checkbox);
        item.appendChild(text);
        elements.pageCheckboxList.appendChild(item);
    }
    
    elements.pagesRange.value = ''; // empty means all
}

function updatePagesRangeFromCheckboxes() {
    const checkboxes = elements.pageCheckboxList.querySelectorAll('input[type="checkbox"]');
    const checkedPages = [];
    checkboxes.forEach(cb => {
        if (cb.checked) {
            checkedPages.push(parseInt(cb.value));
        }
    });
    
    // Create a human readable format e.g. "1-3, 5"
    if (checkedPages.length === checkboxes.length) {
        elements.pagesRange.value = ''; // all selected
        return;
    }
    
    if (checkedPages.length === 0) {
        elements.pagesRange.value = 'なし';
        return;
    }
    
    // Simple comma-separated list of ranges/singles
    let rangeString = '';
    let start = checkedPages[0];
    let prev = checkedPages[0];
    
    for (let i = 1; i < checkedPages.length; i++) {
        const curr = checkedPages[i];
        if (curr !== prev + 1) {
            if (start === prev) {
                rangeString += `${start}, `;
            } else {
                rangeString += `${start}-${prev}, `;
            }
            start = curr;
        }
        prev = curr;
    }
    
    if (start === prev) {
        rangeString += `${start}`;
    } else {
        rangeString += `${start}-${prev}`;
    }
    
    elements.pagesRange.value = rangeString;
}

// Reset UI state to empty app
function resetAppToInitial() {
    state.originalPdfBytes = null;
    state.editedPdfBytes = null;
    state.originalPdfDoc = null;
    state.editedPdfDoc = null;
    state.fileName = '';
    state.fileSize = 0;
    
    elements.pdfDropzone.classList.remove('hidden');
    elements.fileInfoBar.classList.add('hidden');
    elements.editorSection.classList.add('disabled');
    
    elements.welcomeScreen.classList.remove('hidden');
    elements.pdfRenderContainer.classList.add('hidden');
    elements.pdfRenderContainer.innerHTML = '';
    
    elements.previewFooter.classList.add('hidden');
    elements.btnPreviewEdited.classList.add('disabled');
    elements.btnPreviewEdited.classList.remove('active');
    elements.btnPreviewOriginal.classList.add('active');
    
    // Reset secondary merge file
    resetMergeFile();
    
    // Reset forms
    elements.textContent.value = '';
    elements.pagesRange.value = '';
    elements.pageCheckboxList.innerHTML = '<p class="empty-list-text">PDFを読み込むとページ一覧が表示されます</p>';
    
    hideLoading();
}

// --- Preview Engine (PDF.js Render Canvas) ---
async function renderPdfPreview(pdfDoc) {
    elements.welcomeScreen.classList.add('hidden');
    elements.pdfRenderContainer.classList.remove('hidden');
    elements.pdfRenderContainer.innerHTML = '';
    
    const numPages = pdfDoc.numPages;
    showLoading('プレビューを作成中...');
    
    try {
        for (let pageNum = 1; pageNum <= numPages; pageNum++) {
            const page = await pdfDoc.getPage(pageNum);
            
            // Standard scaling for higher clarity preview (1.5 scale)
            const scale = 1.5;
            const viewport = page.getViewport({ scale: scale });
            
            // Outer wrapper for styling
            const pageWrapper = document.createElement('div');
            pageWrapper.className = 'pdf-page-wrapper';
            pageWrapper.dataset.pageNum = pageNum;
            
            // Floating page badge
            const badge = document.createElement('div');
            badge.className = 'page-floating-badge';
            badge.textContent = `${pageNum} / ${numPages} ページ`;
            pageWrapper.appendChild(badge);
            
            // Create Canvas
            const canvas = document.createElement('canvas');
            canvas.className = 'pdf-page-canvas';
            const context = canvas.getContext('2d');
            canvas.height = viewport.height;
            canvas.width = viewport.width;
            
            pageWrapper.appendChild(canvas);
            elements.pdfRenderContainer.appendChild(pageWrapper);
            
            // Render Task
            const renderContext = {
                canvasContext: context,
                viewport: viewport
            };
            await page.render(renderContext).promise;
            
            // Click to set coordinate handler (Only for Original / Active edit mode)
            setupCanvasCoordinatesClick(canvas, pageNum, viewport);
        }
    } catch (err) {
        console.error('レンダリングエラー:', err);
    } finally {
        hideLoading();
    }
}

// Compute PDF points coordinate from Canvas DOM click
function setupCanvasCoordinatesClick(canvas, pageNum, viewport) {
    canvas.addEventListener('click', (e) => {
        // Only allow clicking coordinates when original view mode is active, 
        // and text tab is currently open
        const activeTab = document.querySelector('.tab-btn.active').dataset.tab;
        if (state.currentViewMode !== 'original' || activeTab !== 'tab-text') {
            return;
        }
        
        const rect = canvas.getBoundingClientRect();
        const clickX_css = e.clientX - rect.left;
        const clickY_css = e.clientY - rect.top;
        
        // Convert CSS pixels to Canvas resolution pixels (accounting for Canvas scale)
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const clickX_canvas = clickX_css * scaleX;
        const clickY_canvas = clickY_css * scaleY;
        
        // Convert Canvas resolution to original PDF viewport points
        // PDF points: 1 inch = 72 points. pdf-lib uses points with origin (0,0) at bottom-left.
        // PDF.js viewport coordinates are relative to top-left (0,0).
        const scaleFactor = viewport.scale;
        
        const pdfX = Math.round(clickX_canvas / scaleFactor);
        // Flip Y because pdf-lib is bottom-up
        const pdfY_topDown = clickY_canvas / scaleFactor;
        const pdfHeight_points = viewport.height / scaleFactor;
        const pdfY = Math.round(pdfHeight_points - pdfY_topDown);
        
        // Highlight active coords input
        elements.textX.value = pdfX;
        elements.textY.value = pdfY;
        
        // Switch position mode radio button to Coordinates
        const radioCoords = document.querySelector('input[name="text-pos-type"][value="coords"]');
        radioCoords.checked = true;
        handlePositionModeChange('coords');
        
        // Select matching dropdown page
        elements.textPage.value = pageNum;
        state.selectedPageNum = pageNum;
        
        // Show temporary glowing marker in UI
        showClickMarker(canvas, clickX_css, clickY_css, pdfX, pdfY);
    });
}

function showClickMarker(canvas, x_css, y_css, pdfX, pdfY) {
    // Clear old markers in this wrapper
    const wrapper = canvas.parentElement;
    const oldMarkers = wrapper.querySelectorAll('.click-dot, .click-tooltip');
    oldMarkers.forEach(m => m.remove());
    
    // Add dot
    const dot = document.createElement('div');
    dot.className = 'click-dot';
    dot.style.left = `${x_css}px`;
    dot.style.top = `${y_css}px`;
    
    // Add Tooltip info
    const tooltip = document.createElement('div');
    tooltip.className = 'click-tooltip';
    tooltip.style.left = `${x_css}px`;
    tooltip.style.top = `${y_css}px`;
    tooltip.textContent = `X: ${pdfX}, Y: ${pdfY}`;
    
    wrapper.appendChild(dot);
    wrapper.appendChild(tooltip);
    
    // Remove marker after 3 seconds
    setTimeout(() => {
        dot.remove();
        tooltip.remove();
    }, 3000);
}

// --- Operation Panel Tabs Interaction ---
function setupTabInteractions() {
    elements.tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTabId = btn.dataset.tab;
            
            // Active Tab Buttons
            elements.tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            // Active Tab Panes
            elements.tabPanes.forEach(pane => {
                pane.classList.remove('active');
                if (pane.id === targetTabId) {
                    pane.classList.add('active');
                }
            });
        });
    });
    
    // Original / Edited tab toggle
    elements.btnPreviewOriginal.addEventListener('click', () => {
        if (state.currentViewMode === 'original' || !state.originalPdfDoc) return;
        state.currentViewMode = 'original';
        elements.btnPreviewOriginal.classList.add('active');
        elements.btnPreviewEdited.classList.remove('active');
        renderPdfPreview(state.originalPdfDoc);
    });
    
    elements.btnPreviewEdited.addEventListener('click', () => {
        if (state.currentViewMode === 'edited' || elements.btnPreviewEdited.classList.contains('disabled') || !state.editedPdfDoc) return;
        state.currentViewMode = 'edited';
        elements.btnPreviewEdited.classList.add('active');
        elements.btnPreviewOriginal.classList.remove('active');
        renderPdfPreview(state.editedPdfDoc);
    });
}

// --- Text Tab Setup ---
function setupTextControls() {
    // Dynamic text page selected
    elements.textPage.addEventListener('change', (e) => {
        state.selectedPageNum = parseInt(e.target.value);
    });
    
    // Synced color text hex
    elements.textColor.addEventListener('input', (e) => {
        elements.colorHex.textContent = e.target.value.toLowerCase();
    });
    
    // Position radio logic
    elements.textPosRadios.forEach(radio => {
        radio.addEventListener('change', (e) => {
            handlePositionModeChange(e.target.value);
        });
    });
    
    // Preset Buttons
    elements.presetBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            elements.presetBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.textPresetPosition = btn.dataset.pos;
        });
    });
}

function handlePositionModeChange(value) {
    if (value === 'preset') {
        elements.posPresetConfig.classList.remove('hidden');
        elements.posCoordsConfig.classList.add('hidden');
    } else {
        elements.posPresetConfig.classList.add('hidden');
        elements.posCoordsConfig.classList.remove('hidden');
    }
}

// --- Merge Tab Secondary File Input ---
function setupMergeDropzone() {
    const dropzone = elements.mergeDropzone;
    const fileInput = elements.mergeFileInput;
    
    ['dragenter', 'dragover'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.style.borderColor = 'var(--color-secondary)';
            dropzone.style.background = 'rgba(168, 85, 247, 0.08)';
        }, false);
    });
    
    ['dragleave', 'drop'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.style.borderColor = '';
            dropzone.style.background = '';
        }, false);
    });
    
    dropzone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files.length > 0) {
            handleMergePdfUpload(files[0]);
        }
    });
    
    fileInput.addEventListener('change', (e) => {
        const files = e.target.files;
        if (files.length > 0) {
            handleMergePdfUpload(files[0]);
        }
    });
    
    elements.removeMergeFileBtn.addEventListener('click', () => {
        resetMergeFile();
    });
}

async function handleMergePdfUpload(file) {
    if (file.type !== 'application/pdf' && !file.name.endsWith('.pdf')) {
        alert('PDFファイルを選択してください。');
        return;
    }
    
    state.mergeFileName = file.name;
    const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
    
    try {
        const arrayBuffer = await file.arrayBuffer();
        state.mergePdfBytes = new Uint8Array(arrayBuffer);
        
        elements.mergeDropzone.classList.add('hidden');
        elements.mergeFileInfoBar.classList.remove('hidden');
        elements.mergeFileName.textContent = state.mergeFileName;
        elements.mergeFileSize.textContent = `${sizeMB} MB`;
    } catch (err) {
        console.error('結合用PDFの読み込みエラー:', err);
        alert('ファイルの読み込みに失敗しました。');
        resetMergeFile();
    }
}

function resetMergeFile() {
    state.mergePdfBytes = null;
    state.mergeFileName = '';
    elements.mergeDropzone.classList.remove('hidden');
    elements.mergeFileInfoBar.classList.add('hidden');
    elements.mergeFileInput.value = '';
}

// --- Action Controls (Apply changes & Reset) ---
function setupActions() {
    elements.applyBtn.addEventListener('click', () => {
        applyPdfModifications();
    });
    
    elements.resetBtn.addEventListener('click', () => {
        if (confirm('すべての編集を破棄して、元のPDFファイルの状態に戻しますか？')) {
            elements.textContent.value = '';
            elements.pagesRange.value = '';
            // Recheck all checkboxes
            const checkboxes = elements.pageCheckboxList.querySelectorAll('input[type="checkbox"]');
            checkboxes.forEach(cb => cb.checked = true);
            resetMergeFile();
            
            // Re-render original
            state.editedPdfBytes = null;
            state.editedPdfDoc = null;
            state.currentViewMode = 'original';
            
            elements.btnPreviewOriginal.classList.add('active');
            elements.btnPreviewEdited.classList.remove('active');
            elements.btnPreviewEdited.classList.add('disabled');
            elements.previewFooter.classList.add('hidden');
            
            renderPdfPreview(state.originalPdfDoc);
        }
    });
    
    elements.downloadBtn.addEventListener('click', () => {
        downloadEditedPdf();
    });
}

// Helper to convert HEX color to RGB color decimal fractions (0.0 to 1.0) for PDF-lib
function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16) / 255,
        g: parseInt(result[2], 16) / 255,
        b: parseInt(result[3], 16) / 255
    } : { r: 0, g: 0, b: 0 };
}

// Master execution method using PDF-lib
async function applyPdfModifications() {
    if (!state.originalPdfBytes) return;
    
    // Check if text has Japanese characters
    const text = elements.textContent.value.trim();
    const hasJapanese = /[^\x00-\x7F]/.test(text);
    
    // Proactively download font if text contains Japanese and font is not loaded yet
    if (text && hasJapanese && !state.japaneseFontBytes) {
        showLoading('日本語フォントをダウンロード中（初回のみ数秒かかります）...');
        const loaded = await loadJapaneseFont();
        hideLoading();
        
        if (!loaded) {
            alert('日本語フォント（IPAexGothic）の読み込みに失敗しました。\nネットワーク接続がオフラインであるか、CORS制約によりブロックされた可能性があります。\n\n対策：\n1. しばらく時間を置いてから再度お試しください。\n2. 半角英数字（アルファベット、数字）のみの入力に切り替えてください。');
            return; // Abort
        }
    }
    
    showLoading('PDFに変更を適用しています...');
    
    try {
        // Load original bytes using pdf-lib
        let pdfDoc = await PDFLib.PDFDocument.load(state.originalPdfBytes);
        
        // 1. Text Insertion Operation
        const text = elements.textContent.value.trim();
        if (text) {
            const pageIndex = state.selectedPageNum - 1;
            const totalPages = pdfDoc.getPageCount();
            
            if (pageIndex >= 0 && pageIndex < totalPages) {
                const page = pdfDoc.getPage(pageIndex);
                const { width, height } = page.getSize();
                
                const size = parseInt(elements.textSize.value) || 14;
                const hexColor = elements.textColor.value;
                const rgb = hexToRgb(hexColor);
                
                // Embed Japanese font if available, fallback to Helvetica
                let customFont;
                if (state.japaneseFontBytes) {
                    // Register fontkit
                    pdfDoc.registerFontkit(fontkit);
                    customFont = await pdfDoc.embedFont(state.japaneseFontBytes);
                } else {
                    customFont = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
                }
                
                // Position calculations
                let x = 100;
                let y = 100;
                
                const posType = document.querySelector('input[name="text-pos-type"]:checked').value;
                if (posType === 'preset') {
                    // Approximate text size calculations
                    const textWidth = customFont.widthOfTextAtSize(text, size);
                    const textHeight = size; // standard height approx
                    
                    const padding = 25;
                    switch (state.textPresetPosition) {
                        case 'top-left':
                            x = padding;
                            y = height - textHeight - padding;
                            break;
                        case 'top-center':
                            x = (width / 2) - (textWidth / 2);
                            y = height - textHeight - padding;
                            break;
                        case 'top-right':
                            x = width - textWidth - padding;
                            y = height - textHeight - padding;
                            break;
                        case 'middle-left':
                            x = padding;
                            y = (height / 2) - (textHeight / 2);
                            break;
                        case 'middle-center':
                            x = (width / 2) - (textWidth / 2);
                            y = (height / 2) - (textHeight / 2);
                            break;
                        case 'middle-right':
                            x = width - textWidth - padding;
                            y = (height / 2) - (textHeight / 2);
                            break;
                        case 'bottom-left':
                            x = padding;
                            y = padding + 10; // offset a bit
                            break;
                        case 'bottom-center':
                            x = (width / 2) - (textWidth / 2);
                            y = padding + 10;
                            break;
                        case 'bottom-right':
                            x = width - textWidth - padding;
                            y = padding + 10;
                            break;
                    }
                } else {
                    x = parseInt(elements.textX.value) || 0;
                    y = parseInt(elements.textY.value) || 0;
                }
                
                // Draw text!
                page.drawText(text, {
                    x: x,
                    y: y,
                    size: size,
                    font: customFont,
                    color: PDFLib.rgb(rgb.r, rgb.g, rgb.b)
                });
            }
        }
        
        // 2. Page Organizing / Exclusions (Delete / Split)
        const rangeText = elements.pagesRange.value.trim();
        const totalPages = pdfDoc.getPageCount();
        let targetPages = [];
        
        if (rangeText && rangeText !== 'なし') {
            // Parse custom page ranges e.g. "1-3, 5"
            const parts = rangeText.split(',');
            parts.forEach(part => {
                part = part.trim();
                if (part.includes('-')) {
                    const rangeParts = part.split('-');
                    const start = parseInt(rangeParts[0].trim());
                    const end = parseInt(rangeParts[1].trim());
                    if (!isNaN(start) && !isNaN(end)) {
                        const low = Math.min(start, end);
                        const high = Math.max(start, end);
                        for (let p = low; p <= high; p++) {
                            if (p >= 1 && p <= totalPages) {
                                targetPages.push(p - 1); // 0-indexed
                            }
                        }
                    }
                } else {
                    const pageNum = parseInt(part);
                    if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
                        targetPages.push(pageNum - 1);
                    }
                }
            });
            
            // Remove duplicates and sort
            targetPages = [...new Set(targetPages)].sort((a, b) => a - b);
        } else if (rangeText === 'なし') {
            targetPages = []; // Clear all pages
        } else {
            // Default: All checked ones
            const checkboxes = elements.pageCheckboxList.querySelectorAll('input[type="checkbox"]');
            checkboxes.forEach(cb => {
                if (cb.checked) {
                    const pageNum = parseInt(cb.value);
                    if (pageNum >= 1 && pageNum <= totalPages) {
                        targetPages.push(pageNum - 1);
                    }
                }
            });
        }
        
        // Create new compiled document if pages count modified
        if (targetPages.length < totalPages) {
            const newPdfDoc = await PDFLib.PDFDocument.create();
            const copiedPages = await newPdfDoc.copyPages(pdfDoc, targetPages);
            copiedPages.forEach(page => newPdfDoc.addPage(page));
            pdfDoc = newPdfDoc;
        }
        
        // 3. Merging Additional PDF
        if (state.mergePdfBytes) {
            const externalPdfDoc = await PDFLib.PDFDocument.load(state.mergePdfBytes);
            const externalPageIndices = Array.from({ length: externalPdfDoc.getPageCount() }, (_, i) => i);
            const copiedExternalPages = await pdfDoc.copyPages(externalPdfDoc, externalPageIndices);
            copiedExternalPages.forEach(page => pdfDoc.addPage(page));
        }
        
        // Save the resulting PDF
        state.editedPdfBytes = await pdfDoc.save();
        
        // Re-load in PDF.js for render previewing
        // Use .slice() to copy the buffer and avoid ownership transfer to Web Worker
        state.editedPdfDoc = await pdfjsLib.getDocument({ data: state.editedPdfBytes.slice() }).promise;
        
        // Transition to Edited Tab and View
        elements.btnPreviewEdited.classList.remove('disabled');
        elements.btnPreviewEdited.click(); // programmatically click it to render
        
        // Display download panel
        elements.previewFooter.classList.remove('hidden');
        
    } catch (err) {
        console.error('PDF編集適用エラー:', err);
        alert('PDFの編集適用中にエラーが発生しました: ' + err.message);
    } finally {
        hideLoading();
    }
}

// Download PDF as Blob
function downloadEditedPdf() {
    if (!state.editedPdfBytes) return;
    
    try {
        const blob = new Blob([state.editedPdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.href = url;
        
        // Inject prefix into the original filename
        const originalNameBase = state.fileName.endsWith('.pdf') 
            ? state.fileName.slice(0, -4) 
            : state.fileName;
        a.download = `${originalNameBase}_edited.pdf`;
        
        document.body.appendChild(a);
        a.click();
        
        // Clean up
        setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 100);
        
    } catch (err) {
        console.error('ダウンロードエラー:', err);
        alert('ダウンロードの処理中にエラーが発生しました。');
    }
}

// --- Loading Helper Overlay UI ---
function showLoading(text) {
    elements.loadingText.textContent = text || '処理中...';
    elements.loadingOverlay.classList.remove('hidden');
}

function hideLoading() {
    elements.loadingOverlay.classList.add('hidden');
}
