// Forced Fake Worker Mode: Do not set GlobalWorkerOptions.workerSrc to run everything on the main thread, bypassing all browser security/CORS restrictions completely.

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
    
    // Text Annotation List (accumulated, applied fresh from original each time)
    textAnnotations: [],     // Array of {id, text, page, size, color, posType, presetPos, x, y}
    annotationCounter: 0,    // Auto-increment ID for annotations
    
    // Japanese Font Data
    japaneseFontBytes: null, // Holds IPAexGothic font arrayBuffer
    pageMapping: [],         // Map current UI page index to original absolute page index (0-indexed)
    editingAnnotationId: null, // Track which annotation is currently being edited (null = new annotation mode)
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
    // Primary source is IPA Gothic (ipag.ttf) which is the standard equal-width Gothic font equivalent to MS Gothic.
    const sources = [
        'https://cdn.jsdelivr.net/gh/hyoshiok/ttf-ipafont@master/ipag.ttf', // Primary: IPA Gothic (MS Gothic equivalent)
        'https://cdn.jsdelivr.net/gh/taichi/umlbot@master/.fonts/ipaexg.ttf', // Backup 1: IPAex Gothic
        'https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@master/hinted/ttf/NotoSansJP/NotoSansJP-Regular.ttf' // Backup 2: Noto Sans JP Regular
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
        state.basePdfBytes = state.originalPdfBytes; // base for first edit
        
        // Load in PDF.js for rendering
        // Use .slice() to copy the buffer and avoid ownership transfer to Web Worker
        state.originalPdfDoc = await pdfjsLib.getDocument({ data: state.originalPdfBytes.slice() }).promise;
        state.editedPdfDoc = null;
        
        // Initialize page mapping: 1-to-1 matching original pages
        state.pageMapping = Array.from({ length: state.originalPdfDoc.numPages }, (_, i) => i);
        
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

// Dynamically update textPage dropdown options based on current PDF page count
function updateTextPageSelector(numPages) {
    const currentVal = parseInt(elements.textPage.value) || 1;
    
    elements.textPage.innerHTML = '';
    for (let i = 1; i <= numPages; i++) {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `${i} ページ / 全 ${numPages} ページ`;
        elements.textPage.appendChild(opt);
    }
    
    // Preserve selection if possible, otherwise default to maximum page count
    if (currentVal <= numPages) {
        elements.textPage.value = currentVal;
        state.selectedPageNum = currentVal;
    } else {
        elements.textPage.value = numPages;
        state.selectedPageNum = numPages;
    }
}

// Reset UI state to empty app
function resetAppToInitial() {
    state.originalPdfBytes = null;
    state.editedPdfBytes = null;
    state.originalPdfDoc = null;
    state.editedPdfDoc = null;
    state.fileName = '';
    state.fileSize = 0;
    state.textAnnotations = [];
    state.annotationCounter = 0;
    state.pageMapping = [];
    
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
    
    // Clear annotation list UI
    renderAnnotationList();
    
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
        // Allow clicking coordinates when the text tab is active (both Original and Edited views supported!)
        const activeTab = document.querySelector('.tab-btn.active').dataset.tab;
        if (activeTab !== 'tab-text') {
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
        if (!state.originalPdfDoc) return;
        state.currentViewMode = 'original';
        elements.btnPreviewOriginal.classList.add('active');
        elements.btnPreviewEdited.classList.remove('active');
        
        // Sync text insertion page dropdown to show all original pages
        updateTextPageSelector(state.originalPdfDoc.numPages);
        
        renderPdfPreview(state.originalPdfDoc);
    });
    
    elements.btnPreviewEdited.addEventListener('click', () => {
        if (elements.btnPreviewEdited.classList.contains('disabled') || !state.editedPdfDoc) return;
        state.currentViewMode = 'edited';
        elements.btnPreviewEdited.classList.add('active');
        elements.btnPreviewOriginal.classList.remove('active');
        
        // Sync text insertion page dropdown to show only remaining edited pages
        updateTextPageSelector(state.editedPdfDoc.numPages);
        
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
        applyPdfModifications(true);
    });
    
    elements.resetBtn.addEventListener('click', () => {
        if (confirm('すべての編集を破棄して、元のPDFファイルの状態に戻しますか？')) {
            elements.textContent.value = '';
            elements.pagesRange.value = '';
            // Recheck all checkboxes
            const checkboxes = elements.pageCheckboxList.querySelectorAll('input[type="checkbox"]');
            checkboxes.forEach(cb => cb.checked = true);
            resetMergeFile();
            
            // Clear annotation list
            state.textAnnotations = [];
            state.annotationCounter = 0;
            renderAnnotationList();
            
            // Re-render original
            state.editedPdfBytes = null;
            state.editedPdfDoc = null;
            state.currentViewMode = 'original';
            
            elements.btnPreviewOriginal.classList.add('active');
            elements.btnPreviewEdited.classList.remove('active');
            elements.btnPreviewEdited.classList.add('disabled');
            elements.previewFooter.classList.add('hidden');
            
            // Reset page mapping to original
            state.pageMapping = Array.from({ length: state.originalPdfDoc.numPages }, (_, i) => i);
            
            // Restore page selectors to original PDF state
            populatePageSelectors();
            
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
// addFromForm=true: reads the form and adds a new annotation entry
// addFromForm=false: re-applies existing annotation list only (e.g. after delete)
async function applyPdfModifications(addFromForm = true) {
    if (!state.originalPdfBytes) return;
    
    // --- Step 1: If adding from form, create or update annotation entry ---
    // Only parse the form if the active tab is "tab-text" to prevent duplicate insertions when applying other edits
    if (addFromForm) {
        const activeTabBtn = document.querySelector('.tab-btn.active');
        const activeTab = activeTabBtn ? activeTabBtn.dataset.tab : '';
        
        if (activeTab === 'tab-text') {
            const text = elements.textContent.value.trim();
            if (text) {
                const hasJapanese = /[^\x00-\x7F]/.test(text);
                
                // Proactively download font if text contains Japanese and font is not loaded yet
                if (hasJapanese && !state.japaneseFontBytes) {
                    showLoading('日本語フォントをダウンロード中（初回のみ数秒かかります）...');
                    const loaded = await loadJapaneseFont();
                    hideLoading();
                    if (!loaded) {
                        alert('日本語フォント（IPAexGothic）の読み込みに失敗しました。\nネットワーク接続がオフラインか、CORS制約によりブロックされた可能性があります。\n\n対策：\n1. しばらく時間を置いてから再試行してください。\n2. 半角英数字のみの入力に切り替えてください。');
                        return;
                    }
                }
                
                const posType = document.querySelector('input[name="text-pos-type"]:checked').value;
                
                // Map the currently selected UI page (relative to current display) to the original absolute page number
                const uiPage = parseInt(elements.textPage.value) || 1;
                const originalPage = (state.pageMapping && state.pageMapping[uiPage - 1] !== undefined)
                    ? state.pageMapping[uiPage - 1] + 1
                    : uiPage;
                
                const annotationData = {
                    text: text,
                    page: originalPage,
                    size: parseInt(elements.textSize.value) || 14,
                    color: elements.textColor.value,
                    posType: posType,
                    presetPos: state.textPresetPosition,
                    x: parseInt(elements.textX.value) || 0,
                    y: parseInt(elements.textY.value) || 0,
                });
                
                if (state.editingAnnotationId !== null) {
                    // Edit Mode: Update existing annotation
                    const annIndex = state.textAnnotations.findIndex(a => a.id === state.editingAnnotationId);
                    if (annIndex !== -1) {
                        state.textAnnotations[annIndex] = {
                            ...state.textAnnotations[annIndex],
                            ...annotationData
                        };
                    }
                    // Clear editing state
                    state.editingAnnotationId = null;
                    elements.applyBtn.innerHTML = '<i class="fa-solid fa-gears"></i> 編集を適用する';
                    elements.applyBtn.classList.remove('edit-mode-active');
                } else {
                    // New Mode: Add a new annotation to the list, mapping it to the absolute page of the original PDF
                    state.textAnnotations.push({
                        id: ++state.annotationCounter,
                        ...annotationData
                    });
                }
                
                // Clear the input text field to prevent double insertion on subsequent tab applies
                elements.textContent.value = '';
            }
        }
    }
    
    showLoading('PDFに変更を適用しています...');
    
    try {
        // --- Step 2: Always load from ORIGINAL PDF (no cumulative base) ---
        let pdfDoc = await PDFLib.PDFDocument.load(state.originalPdfBytes);
        
        // --- Step 3: Page Organizing / Exclusions ---
        const rangeText = elements.pagesRange.value.trim();
        const totalPages = pdfDoc.getPageCount();
        let targetPages = [];
        
        if (rangeText && rangeText !== 'なし') {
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
                            if (p >= 1 && p <= totalPages) targetPages.push(p - 1);
                        }
                    }
                } else {
                    const pageNum = parseInt(part);
                    if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) targetPages.push(pageNum - 1);
                }
            });
            targetPages = [...new Set(targetPages)].sort((a, b) => a - b);
        } else if (rangeText === 'なし') {
            targetPages = [];
        } else {
            const checkboxes = elements.pageCheckboxList.querySelectorAll('input[type="checkbox"]');
            checkboxes.forEach(cb => {
                if (cb.checked) {
                    const pageNum = parseInt(cb.value);
                    if (pageNum >= 1 && pageNum <= totalPages) targetPages.push(pageNum - 1);
                }
            });
        }
        
        if (targetPages.length < totalPages) {
            const newPdfDoc = await PDFLib.PDFDocument.create();
            const copiedPages = await newPdfDoc.copyPages(pdfDoc, targetPages);
            copiedPages.forEach(page => newPdfDoc.addPage(page));
            pdfDoc = newPdfDoc;
            
            // Update page mapping based on exclusion
            state.pageMapping = [...targetPages];
        } else {
            // No exclusion — page mapping is 1-to-1 match of all original pages
            state.pageMapping = Array.from({ length: totalPages }, (_, i) => i);
        }
        
        // --- Step 4: Merge Additional PDF ---
        if (state.mergePdfBytes) {
            const externalPdfDoc = await PDFLib.PDFDocument.load(state.mergePdfBytes);
            const externalPageIndices = Array.from({ length: externalPdfDoc.getPageCount() }, (_, i) => i);
            
            // Append newly merged pages mapping as virtual indexes beyond the original PDF boundaries
            const startIdx = state.originalPdfDoc ? state.originalPdfDoc.numPages : totalPages;
            for (let i = 0; i < externalPdfDoc.getPageCount(); i++) {
                state.pageMapping.push(startIdx + i);
            }
            
            const copiedExternalPages = await pdfDoc.copyPages(externalPdfDoc, externalPageIndices);
            copiedExternalPages.forEach(page => pdfDoc.addPage(page));
        }
        
        // --- Step 5: Apply ALL annotations in the list (on the final organized/merged PDF) ---
        if (state.textAnnotations.length > 0) {
            // Check if any annotation needs Japanese font
            const needJapanese = state.textAnnotations.some(ann => /[^\x00-\x7F]/.test(ann.text));
            
            let japaneseFont = null;
            let latinFont = null;
            
            // Embed fonts once for the whole document
            if (needJapanese && state.japaneseFontBytes) {
                pdfDoc.registerFontkit(fontkit);
                japaneseFont = await pdfDoc.embedFont(state.japaneseFontBytes);
            }
            latinFont = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
            
            for (const ann of state.textAnnotations) {
                // ann.page is the original absolute page number (1-indexed)
                const originalPageIndex = ann.page - 1;
                
                // Map the original absolute index back to the current organized/merged page index
                const targetPageIndex = state.pageMapping.indexOf(originalPageIndex);
                
                // Skip if this page has been excluded in the page organizer
                if (targetPageIndex === -1 || targetPageIndex >= pdfDoc.getPageCount()) continue;
                
                const page = pdfDoc.getPage(targetPageIndex);
                const { width, height } = page.getSize();
                const rgb = hexToRgb(ann.color);
                
                const hasJapanese = /[^\x00-\x7F]/.test(ann.text);
                const font = (hasJapanese && japaneseFont) ? japaneseFont : latinFont;
                
                let x = 100, y = 100;
                
                if (ann.posType === 'preset') {
                    const textWidth = font.widthOfTextAtSize(ann.text, ann.size);
                    const textHeight = ann.size;
                    const padding = 25;
                    switch (ann.presetPos) {
                        case 'top-left':     x = padding;                      y = height - textHeight - padding; break;
                        case 'top-center':   x = (width/2) - (textWidth/2);   y = height - textHeight - padding; break;
                        case 'top-right':    x = width - textWidth - padding;  y = height - textHeight - padding; break;
                        case 'middle-left':  x = padding;                      y = (height/2) - (textHeight/2);  break;
                        case 'middle-center':x = (width/2) - (textWidth/2);   y = (height/2) - (textHeight/2);  break;
                        case 'middle-right': x = width - textWidth - padding;  y = (height/2) - (textHeight/2);  break;
                        case 'bottom-left':  x = padding;                      y = padding + 10;                  break;
                        case 'bottom-center':x = (width/2) - (textWidth/2);   y = padding + 10;                  break;
                        case 'bottom-right': x = width - textWidth - padding;  y = padding + 10;                  break;
                    }
                } else {
                    x = ann.x;
                    y = ann.y;
                }
                
                page.drawText(ann.text, {
                    x: x,
                    y: y,
                    size: ann.size,
                    font: font,
                    color: PDFLib.rgb(rgb.r, rgb.g, rgb.b)
                });
            }
        }
        
        // --- Step 6: Save & Render ---
        state.editedPdfBytes = await pdfDoc.save();
        state.editedPdfDoc = await pdfjsLib.getDocument({ data: state.editedPdfBytes.slice() }).promise;
        
        // Dynamically update textPage selector options based on new PDF page count
        updateTextPageSelector(state.editedPdfDoc.numPages);
        
        elements.btnPreviewEdited.classList.remove('disabled');
        elements.btnPreviewEdited.click();
        elements.previewFooter.classList.remove('hidden');
        
        // Update annotation list UI
        renderAnnotationList();
        
    } catch (err) {
        // Roll back: if we just added an annotation and it failed, remove it
        if (addFromForm && state.textAnnotations.length > 0) {
            state.textAnnotations.pop();
        }
        console.error('PDF編集適用エラー:', err);
        alert('PDFの編集適用中にエラーが発生しました: ' + err.message);
    } finally {
        hideLoading();
    }
}

// Render the list of added text annotations below the form
function renderAnnotationList() {
    const list = document.getElementById('annotation-list');
    if (!list) return;
    
    if (state.textAnnotations.length === 0) {
        list.innerHTML = '';
        return;
    }
    
    const posLabel = (ann) => {
        if (ann.posType !== 'preset') return `X:${ann.x} / Y:${ann.y}`;
        const labels = {
            'top-left': '左上', 'top-center': '上中央', 'top-right': '右上',
            'middle-left': '左中', 'middle-center': '中央', 'middle-right': '右中',
            'bottom-left': '左下', 'bottom-center': '下中央', 'bottom-right': '右下',
        };
        return labels[ann.presetPos] || ann.presetPos;
    };
    
    const preview = (t) => t.length > 18 ? t.substring(0, 18) + '…' : t;
    
    // Add notice if we are in Edit Mode
    let editModeNotice = '';
    if (state.editingAnnotationId !== null) {
        editModeNotice = `
            <div class="edit-mode-notice">
                <span><i class="fa-solid fa-pen-to-square"></i> テキスト編集モード中</span>
                <button type="button" class="cancel-edit-btn" onclick="cancelEditAnnotation()" title="編集をキャンセル">キャンセル</button>
            </div>
        `;
    }
    
    list.innerHTML = `
        <div class="annotation-list-header">
            <i class="fa-solid fa-layer-group"></i>
            <span>追加済みテキスト（${state.textAnnotations.length}件）</span>
        </div>
        ${editModeNotice}
        ${state.textAnnotations.map(ann => {
            const isEditing = ann.id === state.editingAnnotationId;
            return `
                <div class="annotation-item ${isEditing ? 'editing-highlight' : ''}">
                    <div class="annotation-color-dot" style="background:${ann.color}"></div>
                    <div class="annotation-info">
                        <span class="annotation-text-preview">${preview(ann.text)} ${isEditing ? '<span class="editing-badge">編集中</span>' : ''}</span>
                        <span class="annotation-meta">${ann.page}P · ${ann.size}px · ${posLabel(ann)}</span>
                    </div>
                    <div class="annotation-item-actions">
                        <button type="button" class="annotation-action-btn edit-btn" onclick="startEditAnnotation(${ann.id})" title="この追記を編集">
                            <i class="fa-solid fa-pencil"></i>
                        </button>
                        <button type="button" class="annotation-action-btn delete-btn" onclick="deleteAnnotation(${ann.id})" title="この追記を削除">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('')}
    `;
}

// Start editing a specific annotation (populates form fields)
function startEditAnnotation(id) {
    const ann = state.textAnnotations.find(a => a.id === id);
    if (!ann) return;
    
    // Set editing state
    state.editingAnnotationId = id;
    
    // Switch to Text Tab to make sure user sees the form
    const tabBtnText = document.querySelector('.tab-btn[data-tab="tab-text"]');
    if (tabBtnText) tabBtnText.click();
    
    // Populate form with current annotation values
    elements.textContent.value = ann.text;
    elements.textSize.value = ann.size;
    elements.textColor.value = ann.color;
    elements.colorHex.textContent = ann.color.toLowerCase();
    
    // If the page is currently in range, map it back to UI page index
    let uiPage = ann.page;
    if (state.pageMapping && state.pageMapping.length > 0) {
        // Look up where this original absolute page index sits in the current pageMapping
        const idx = state.pageMapping.indexOf(ann.page - 1);
        if (idx !== -1) {
            uiPage = idx + 1;
        }
    }
    
    elements.textPage.value = uiPage;
    state.selectedPageNum = uiPage;
    
    // Set Position Mode radio
    const radioPos = document.querySelector(`input[name="text-pos-type"][value="${ann.posType}"]`);
    if (radioPos) {
        radioPos.checked = true;
        handlePositionModeChange(ann.posType);
    }
    
    if (ann.posType === 'preset') {
        state.textPresetPosition = ann.presetPos;
        elements.presetBtns.forEach(btn => {
            btn.classList.remove('active');
            if (btn.dataset.pos === ann.presetPos) {
                btn.classList.add('active');
            }
        });
    } else {
        elements.textX.value = ann.x;
        elements.textY.value = ann.y;
    }
    
    // Update Apply button text to reflect Edit Mode
    elements.applyBtn.innerHTML = '<i class="fa-solid fa-check"></i> 変更を確定する';
    elements.applyBtn.classList.add('edit-mode-active');
    
    // Scroll to panel top to ensure form visibility
    document.querySelector('.control-panel').scrollTop = 0;
    
    renderAnnotationList();
}

// Cancel current editing session
function cancelEditAnnotation() {
    state.editingAnnotationId = null;
    
    // Reset form fields
    elements.textContent.value = '';
    elements.applyBtn.innerHTML = '<i class="fa-solid fa-gears"></i> 編集を適用する';
    elements.applyBtn.classList.remove('edit-mode-active');
    
    renderAnnotationList();
}

// Expose functions globally for inline HTML onclick handlers
window.startEditAnnotation = startEditAnnotation;
window.cancelEditAnnotation = cancelEditAnnotation;

// Remove a specific annotation and re-render the PDF
async function deleteAnnotation(id) {
    state.textAnnotations = state.textAnnotations.filter(a => a.id !== id);
    
    if (state.textAnnotations.length === 0 && !state.mergePdfBytes) {
        // Nothing left — revert to original view
        renderAnnotationList();
        state.editedPdfBytes = null;
        state.editedPdfDoc = null;
        state.currentViewMode = 'original';
        elements.btnPreviewOriginal.classList.add('active');
        elements.btnPreviewEdited.classList.remove('active');
        elements.btnPreviewEdited.classList.add('disabled');
        elements.previewFooter.classList.add('hidden');
        
        // Reset page mapping to original
        state.pageMapping = Array.from({ length: state.originalPdfDoc.numPages }, (_, i) => i);
        
        // Restore page selectors to original PDF state
        populatePageSelectors();
        
        renderPdfPreview(state.originalPdfDoc);
        return;
    }
    
    // Re-apply remaining annotations
    await applyPdfModifications(false);
}

// Download PDF as Blob with custom filename and directory selection (using modern File System Access API)
async function downloadEditedPdf() {
    if (!state.editedPdfBytes) return;
    
    // Generate default suggested filename
    const originalNameBase = state.fileName.endsWith('.pdf') 
        ? state.fileName.slice(0, -4) 
        : state.fileName;
    const defaultSuggestedName = `${originalNameBase}_edited.pdf`;
    
    // Method 1: Use modern File System Access API (allows Directory selection and Filename specification)
    if ('showSaveFilePicker' in window) {
        try {
            const options = {
                suggestedName: defaultSuggestedName,
                types: [{
                    description: 'PDF Document',
                    accept: {
                        'application/pdf': ['.pdf']
                    }
                }]
            };
            
            // Prompt user with OS standard "Save As" dialog allowing folder/filename selection
            const handle = await window.showSaveFilePicker(options);
            
            showLoading('PDFファイルを保存中...');
            
            const writable = await handle.createWritable();
            await writable.write(state.editedPdfBytes);
            await writable.close();
            
            hideLoading();
            console.log('PDF saved successfully via File System Access API');
            return; // Exit on successful modern save
        } catch (err) {
            hideLoading();
            // If the user cancelled the dialog, just abort quietly
            if (err.name === 'AbortError') {
                console.log('Save operation aborted by user');
                return;
            }
            console.warn('File System Access API failed or blocked, falling back to legacy download:', err);
        }
    }
    
    // Method 2: Fallback for older browsers or if API is blocked (shows prompt dialog for custom filename)
    const userFileName = prompt('保存するPDFのファイル名を入力してください（.pdf は自動付与されます）:', defaultSuggestedName.slice(0, -4));
    
    // Exit if user cancelled the prompt
    if (userFileName === null) return;
    
    const finalFileName = userFileName.trim() === '' 
        ? defaultSuggestedName 
        : `${userFileName.trim()}.pdf`;
    
    try {
        const blob = new Blob([state.editedPdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = finalFileName;
        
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

// Global Error Handlers to display unexpected JavaScript exceptions immediately on user's screen
window.addEventListener('error', (event) => {
    console.error('PaperCraft PDF Global Error:', event.error);
    alert(`システムエラーが発生しました。\nエラー内容: ${event.message}\n場所: ${event.filename} (行: ${event.lineno})`);
});

window.addEventListener('unhandledrejection', (event) => {
    console.error('PaperCraft PDF Unhandled Rejection:', event.reason);
    alert(`非同期エラーが発生しました。\nエラー内容: ${event.reason ? event.reason.message || event.reason : '不明なエラー'}`);
});
