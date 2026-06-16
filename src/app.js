const App = {
    // 状态
    file_list: [],
    frame_count: 0,
    current_frame: 0,
    is_playing: false,
    play_speed: 1,
    brightness: 0,
    contrast: 100,
    zoom: 1,
    roi_tool: null,
    rois: [],
    drug_events: [],
    survival_result: null,
    morphology_result: null,
    toxicity_result: null,
    project_name: '',
    image_source: '',
    source_type: '',
    image_width: 0,
    image_height: 0,
    play_timer: null,
    drawing_roi: false,
    roi_start: null,
    polygon_points: [],
    survival_chart: null,
    morphology_chart: null,

    // 图像导入
    async importImages() {
        const { open } = window.__TAURI__.dialog;
        const selected = await open({
            multiple: false,
            directory: true,
            title: '选择图像文件夹或TIFF文件'
        });
        if (!selected) return;

        const path = typeof selected === 'string' ? selected : selected;
        const file_type = await this.detectSourceType(path);

        const invoke = window.__TAURI__.core.invoke;
        try {
            this.setStatus('正在导入图像...');
            const result = await invoke('import_images', { path: path, fileType: file_type });
            this.file_list = result.file_list;
            this.frame_count = result.frame_count;
            this.image_width = result.width;
            this.image_height = result.height;
            this.image_source = path;
            this.source_type = result.source_type;
            this.current_frame = 0;

            document.getElementById('timeline-slider').max = this.frame_count - 1;
            document.getElementById('reference-frame').max = this.frame_count - 1;
            document.getElementById('image-placeholder').classList.add('hidden');

            this.updateFrameInfo();
            await this.displayFrame(0);
            this.setStatus('导入完成，共 ' + this.frame_count + ' 帧');
        } catch (e) {
            this.setStatus('导入失败: ' + e);
        }
    },

    async detectSourceType(path) {
        const ext = path.split('.').pop().toLowerCase();
        if (['tif', 'tiff'].includes(ext)) return 'tiff';
        return 'folder';
    },

    // 显示帧
    async displayFrame(index) {
        if (index < 0 || index >= this.file_list.length) return;
        this.current_frame = index;

        const filePath = this.file_list[index];
        const invoke = window.__TAURI__.core.invoke;

        try {
            const result = await invoke('get_frame', {
                path: filePath,
                frameIndex: index,
                brightness: this.brightness,
                contrast: this.contrast / 100
            });

            const canvas = document.getElementById('main-canvas');
            const ctx = canvas.getContext('2d');
            const img = new Image();
            img.onload = () => {
                canvas.width = img.width;
                canvas.height = img.height;
                ctx.drawImage(img, 0, 0);
                this.drawRois();
                this.resizeCanvases();
            };
            img.src = 'data:image/png;base64,' + result.base64;
        } catch (e) {
            console.error('显示帧失败:', e);
        }

        this.updateFrameInfo();
    },

    resizeCanvases() {
        const container = document.getElementById('image-container');
        const mainCanvas = document.getElementById('main-canvas');
        const roiCanvas = document.getElementById('roi-canvas');

        if (mainCanvas.width > 0 && mainCanvas.height > 0) {
            roiCanvas.width = mainCanvas.width;
            roiCanvas.height = mainCanvas.height;
            roiCanvas.style.width = mainCanvas.style.width || mainCanvas.width + 'px';
            roiCanvas.style.height = mainCanvas.style.height || mainCanvas.height + 'px';
        }
    },

    // 播放控制
    togglePlay() {
        if (this.is_playing) {
            this.pause();
        } else {
            this.play();
        }
    },

    play() {
        if (this.file_list.length === 0) return;
        this.is_playing = true;
        document.getElementById('icon-play').style.display = 'none';
        document.getElementById('icon-pause').style.display = 'block';
        this.scheduleNextFrame();
    },

    pause() {
        this.is_playing = false;
        document.getElementById('icon-play').style.display = 'block';
        document.getElementById('icon-pause').style.display = 'none';
        if (this.play_timer) {
            clearTimeout(this.play_timer);
            this.play_timer = null;
        }
    },

    scheduleNextFrame() {
        if (!this.is_playing) return;
        const interval = 1000 / (this.play_speed * 2); // 基础2fps * speed
        this.play_timer = setTimeout(() => {
            const next = (this.current_frame + 1) % this.frame_count;
            this.seekFrame(next);
            this.scheduleNextFrame();
        }, interval);
    },

    setSpeed(val) {
        this.play_speed = parseFloat(val);
    },

    prevFrame() {
        if (this.current_frame > 0) {
            this.seekFrame(this.current_frame - 1);
        }
    },

    nextFrame() {
        if (this.current_frame < this.frame_count - 1) {
            this.seekFrame(this.current_frame + 1);
        }
    },

    seekFrame(index) {
        this.current_frame = Math.max(0, Math.min(index, this.frame_count - 1));
        document.getElementById('timeline-slider').value = this.current_frame;
        this.displayFrame(this.current_frame);
    },

    setBrightness(val) {
        this.brightness = parseFloat(val);
        this.displayFrame(this.current_frame);
    },

    setContrast(val) {
        this.contrast = parseFloat(val);
        this.displayFrame(this.current_frame);
    },

    updateFrameInfo() {
        document.getElementById('frame-info').textContent = '帧: ' + (this.current_frame + 1) + ' / ' + this.frame_count;
        document.getElementById('status-frame').textContent = '帧: ' + (this.current_frame + 1) + '/' + this.frame_count;
        document.getElementById('status-size').textContent = '尺寸: ' + this.image_width + 'x' + this.image_height;

        const progress = this.frame_count > 1 ? (this.current_frame / (this.frame_count - 1)) * 100 : 0;
        document.getElementById('timeline-progress').style.width = progress + '%';
    },

    // ROI工具
    setRoiTool(tool) {
        document.querySelectorAll('.toolbar-group .tool-btn').forEach(b => b.classList.remove('active'));
        if (this.roi_tool === tool) {
            this.roi_tool = null;
            this.drawing_roi = false;
            return;
        }
        this.roi_tool = tool;
        this.polygon_points = [];
        const btnId = tool === 'rectangle' ? 'roi-rect' : tool === 'circle' ? 'roi-circle' : 'roi-polygon';
        document.getElementById(btnId).classList.add('active');
    },

    clearRois() {
        this.rois = [];
        this.drawRois();
        this.updateRoiList();
    },

    addRoiFromList() {
        const id = 'roi_' + Date.now();
        const colors = ['#4a9eff', '#4caf50', '#ff9800', '#e91e63', '#9c27b0', '#00bcd4'];
        const color = colors[this.rois.length % colors.length];
        this.rois.push({
            id,
            name: 'ROI ' + (this.rois.length + 1),
            shape_type: 'rectangle',
            points: [0.2, 0.2, 0.8, 0.8],
            color,
            visible: true
        });
        this.drawRois();
        this.updateRoiList();
    },

    drawRois() {
        const canvas = document.getElementById('roi-canvas');
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        for (const roi of this.rois) {
            if (!roi.visible) continue;
            ctx.strokeStyle = roi.color;
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 3]);

            const w = canvas.width;
            const h = canvas.height;

            if (roi.shape_type === 'rectangle') {
                const x = roi.points[0] * w;
                const y = roi.points[1] * h;
                const rw = (roi.points[2] - roi.points[0]) * w;
                const rh = (roi.points[3] - roi.points[1]) * h;
                ctx.strokeRect(x, y, rw, rh);
            } else if (roi.shape_type === 'circle') {
                const cx = roi.points[0] * w;
                const cy = roi.points[1] * h;
                const rx = roi.points[2] * w;
                const ry = roi.points[3] * h;
                ctx.beginPath();
                ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
                ctx.stroke();
            } else if (roi.shape_type === 'polygon' && roi.points.length >= 4) {
                ctx.beginPath();
                ctx.moveTo(roi.points[0] * w, roi.points[1] * h);
                for (let i = 2; i < roi.points.length; i += 2) {
                    ctx.lineTo(roi.points[i] * w, roi.points[i + 1] * h);
                }
                ctx.closePath();
                ctx.stroke();
            }

            // ROI名称
            ctx.setLineDash([]);
            ctx.fillStyle = roi.color;
            ctx.font = '12px sans-serif';
            const labelX = (roi.points[0] || 0) * w + 4;
            const labelY = (roi.points[1] || 0) * h - 4;
            ctx.fillText(roi.name, labelX, labelY > 14 ? labelY : 14);
        }
    },

    updateRoiList() {
        const container = document.getElementById('roi-list-container');
        if (this.rois.length === 0) {
            container.innerHTML = '<p class="no-data">尚未标记ROI区域</p>';
            return;
        }
        container.innerHTML = this.rois.map(roi => `
            <div class="roi-item">
                <div class="roi-color" style="background:${roi.color}"></div>
                <span class="roi-name">${roi.name}</span>
                <div class="roi-actions">
                    <button class="roi-btn" onclick="App.toggleRoiVisibility('${roi.id}')" title="显示/隐藏">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            ${roi.visible ? '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>' : '<path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>'}
                        </svg>
                    </button>
                    <button class="roi-btn" onclick="App.deleteRoi('${roi.id}')" title="删除">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                    </button>
                </div>
            </div>
        `).join('');
    },

    toggleRoiVisibility(id) {
        const roi = this.rois.find(r => r.id === id);
        if (roi) {
            roi.visible = !roi.visible;
            this.drawRois();
            this.updateRoiList();
        }
    },

    deleteRoi(id) {
        this.rois = this.rois.filter(r => r.id !== id);
        this.drawRois();
        this.updateRoiList();
    },

    // ROI画布交互
    setupCanvasInteraction() {
        const canvas = document.getElementById('roi-canvas');
        let startX, startY;

        canvas.addEventListener('mousedown', (e) => {
            if (!this.roi_tool) return;
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            startX = (e.clientX - rect.left) * scaleX / canvas.width;
            startY = (e.clientY - rect.top) * scaleY / canvas.height;

            if (this.roi_tool === 'polygon') {
                this.polygon_points.push(startX, startY);
                this.drawPolygonPreview();
                return;
            }

            this.drawing_roi = true;
            this.roi_start = { x: startX, y: startY };
        });

        canvas.addEventListener('mousemove', (e) => {
            if (!this.drawing_roi || !this.roi_tool) return;
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            const curX = (e.clientX - rect.left) * scaleX / canvas.width;
            const curY = (e.clientY - rect.top) * scaleY / canvas.height;

            this.drawRois();
            const ctx = canvas.getContext('2d');
            ctx.strokeStyle = '#4a9eff';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 3]);

            if (this.roi_tool === 'rectangle') {
                ctx.strokeRect(
                    this.roi_start.x * canvas.width,
                    this.roi_start.y * canvas.height,
                    (curX - this.roi_start.x) * canvas.width,
                    (curY - this.roi_start.y) * canvas.height
                );
            } else if (this.roi_tool === 'circle') {
                const cx = (this.roi_start.x + curX) / 2;
                const cy = (this.roi_start.y + curY) / 2;
                const rx = Math.abs(curX - this.roi_start.x) / 2;
                const ry = Math.abs(curY - this.roi_start.y) / 2;
                ctx.beginPath();
                ctx.ellipse(cx * canvas.width, cy * canvas.height, rx * canvas.width, ry * canvas.height, 0, 0, Math.PI * 2);
                ctx.stroke();
            }
        });

        canvas.addEventListener('mouseup', (e) => {
            if (!this.drawing_roi || !this.roi_tool) return;
            this.drawing_roi = false;

            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            const endX = (e.clientX - rect.left) * scaleX / canvas.width;
            const endY = (e.clientY - rect.top) * scaleY / canvas.height;

            const colors = ['#4a9eff', '#4caf50', '#ff9800', '#e91e63', '#9c27b0', '#00bcd4'];
            const color = colors[this.rois.length % colors.length];
            const id = 'roi_' + Date.now();

            if (this.roi_tool === 'rectangle') {
                const x1 = Math.min(this.roi_start.x, endX);
                const y1 = Math.min(this.roi_start.y, endY);
                const x2 = Math.max(this.roi_start.x, endX);
                const y2 = Math.max(this.roi_start.y, endY);
                if (Math.abs(x2 - x1) > 0.01 && Math.abs(y2 - y1) > 0.01) {
                    this.rois.push({
                        id, name: 'ROI ' + (this.rois.length + 1),
                        shape_type: 'rectangle',
                        points: [x1, y1, x2, y2],
                        color, visible: true
                    });
                }
            } else if (this.roi_tool === 'circle') {
                const cx = (this.roi_start.x + endX) / 2;
                const cy = (this.roi_start.y + endY) / 2;
                const rx = Math.abs(endX - this.roi_start.x) / 2;
                const ry = Math.abs(endY - this.roi_start.y) / 2;
                if (rx > 0.01 && ry > 0.01) {
                    this.rois.push({
                        id, name: 'ROI ' + (this.rois.length + 1),
                        shape_type: 'circle',
                        points: [cx, cy, rx, ry],
                        color, visible: true
                    });
                }
            }

            this.drawRois();
            this.updateRoiList();
        });

        canvas.addEventListener('dblclick', () => {
            if (this.roi_tool === 'polygon' && this.polygon_points.length >= 6) {
                const colors = ['#4a9eff', '#4caf50', '#ff9800', '#e91e63', '#9c27b0', '#00bcd4'];
                const color = colors[this.rois.length % colors.length];
                const id = 'roi_' + Date.now();
                this.rois.push({
                    id, name: 'ROI ' + (this.rois.length + 1),
                    shape_type: 'polygon',
                    points: [...this.polygon_points],
                    color, visible: true
                });
                this.polygon_points = [];
                this.drawRois();
                this.updateRoiList();
            }
        });

        // 缩放
        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY > 0 ? -0.1 : 0.1;
            this.zoom = Math.max(0.25, Math.min(4, this.zoom + delta));
            const mainCanvas = document.getElementById('main-canvas');
            mainCanvas.style.transform = 'scale(' + this.zoom + ')';
            canvas.style.transform = 'scale(' + this.zoom + ')';
            document.getElementById('status-zoom').textContent = '缩放: ' + Math.round(this.zoom * 100) + '%';
        });
    },

    drawPolygonPreview() {
        this.drawRois();
        if (this.polygon_points.length < 4) return;
        const canvas = document.getElementById('roi-canvas');
        const ctx = canvas.getContext('2d');
        ctx.strokeStyle = '#4a9eff';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        ctx.moveTo(this.polygon_points[0] * canvas.width, this.polygon_points[1] * canvas.height);
        for (let i = 2; i < this.polygon_points.length; i += 2) {
            ctx.lineTo(this.polygon_points[i] * canvas.width, this.polygon_points[i + 1] * canvas.height);
        }
        ctx.stroke();
    },

    // 药物事件
    addDrugEvent() {
        document.getElementById('drug-frame').value = this.current_frame;
        document.getElementById('drug-event-modal').style.display = 'flex';
    },

    closeDrugModal() {
        document.getElementById('drug-event-modal').style.display = 'none';
    },

    confirmDrugEvent() {
        const evt = {
            id: 'drug_' + Date.now(),
            name: document.getElementById('drug-event-name').value || '药物处理',
            frame_index: parseInt(document.getElementById('drug-frame').value) || 0,
            drug_name: document.getElementById('drug-name').value || '',
            concentration: document.getElementById('drug-concentration').value || ''
        };
        this.drug_events.push(evt);
        this.renderTimelineEvents();
        this.closeDrugModal();
    },

    renderTimelineEvents() {
        const container = document.getElementById('timeline-events');
        container.innerHTML = '';
        for (const evt of this.drug_events) {
            const pos = this.frame_count > 1 ? (evt.frame_index / (this.frame_count - 1)) * 100 : 0;
            const div = document.createElement('div');
            div.className = 'timeline-event';
            div.style.left = pos + '%';
            div.setAttribute('data-label', evt.name);
            container.appendChild(div);
        }
    },

    // 分析功能
    getAnalysisParams() {
        return {
            threshold_method: document.getElementById('threshold-method').value,
            manual_threshold: parseInt(document.getElementById('manual-threshold').value),
            min_cell_area: parseInt(document.getElementById('min-cell-area').value) || 10,
            max_cell_area: parseInt(document.getElementById('max-cell-area').value) || 10000,
            reference_frame: parseInt(document.getElementById('reference-frame').value) || 0
        };
    },

    async runSurvivalAnalysis() {
        if (this.file_list.length === 0) {
            // 无真实图像时自动加载演示数据
            this.loadDemoData();
            return;
        }
        this.setStatus('正在分析存活率...');
        const params = this.getAnalysisParams();
        const roi = this.rois.find(r => r.visible) || null;

        try {
            const invoke = window.__TAURI__.core.invoke;
            const result = await invoke('analyze_survival', {
                params: {
                    file_list: this.file_list,
                    roi: roi,
                    threshold_method: params.threshold_method,
                    manual_threshold: params.manual_threshold,
                    min_cell_area: params.min_cell_area,
                    max_cell_area: params.max_cell_area,
                    reference_frame: params.reference_frame
                }
            });
            this.survival_result = result;
            this.renderSurvivalChart(result);
            this.renderSurvivalSummary(result);
            this.switchTab('survival');
            this.setStatus('存活率分析完成');
        } catch (e) {
            this.setStatus('分析失败: ' + e);
        }
    },

    renderSurvivalChart(result) {
        const ctx = document.getElementById('survival-chart').getContext('2d');
        if (this.survival_chart) this.survival_chart.destroy();

        this.survival_chart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: result.frame_indices.map(i => '帧' + (i + 1)),
                datasets: [{
                    label: '存活率 (%)',
                    data: result.survival_rates,
                    borderColor: '#4caf50',
                    backgroundColor: 'rgba(76,175,80,0.1)',
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2,
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { labels: { color: '#9e9e9e' } }
                },
                scales: {
                    x: { ticks: { color: '#666', maxTicksLimit: 10 }, grid: { color: '#2d323c' } },
                    y: { min: 0, max: 120, ticks: { color: '#666' }, grid: { color: '#2d323c' } }
                }
            }
        });
    },

    renderSurvivalSummary(result) {
        const el = document.getElementById('survival-summary');
        const initial = result.survival_rates[0] || 0;
        const final = result.survival_rates[result.survival_rates.length - 1] || 0;
        const min = Math.min(...result.survival_rates);
        const decline = initial - final;
        el.innerHTML = `
            <div><b>参考帧细胞数:</b> ${result.reference_count}</div>
            <div><b>初始存活率:</b> ${initial.toFixed(1)}%</div>
            <div><b>最终存活率:</b> ${final.toFixed(1)}%</div>
            <div><b>最低存活率:</b> ${min.toFixed(1)}%</div>
            <div><b>总下降:</b> ${decline.toFixed(1)}%</div>
            <div><b>使用阈值:</b> ${result.threshold_used}</div>
        `;
    },

    async runMorphologyAnalysis() {
        if (this.file_list.length === 0) {
            // 无真实图像时自动加载演示数据
            this.loadDemoData();
            this.switchTab('morphology');
            return;
        }
        this.setStatus('正在分析形态变化...');
        const params = this.getAnalysisParams();
        const roi = this.rois.find(r => r.visible) || null;

        try {
            const invoke = window.__TAURI__.core.invoke;
            const result = await invoke('analyze_morphology', {
                params: {
                    file_list: this.file_list,
                    roi: roi,
                    threshold_method: params.threshold_method,
                    manual_threshold: params.manual_threshold,
                    min_cell_area: params.min_cell_area,
                    max_cell_area: params.max_cell_area
                }
            });
            this.morphology_result = result;
            this.renderMorphologyChart(result);
            this.renderMorphologySummary(result);
            this.switchTab('morphology');
            this.setStatus('形态变化分析完成');
        } catch (e) {
            this.setStatus('分析失败: ' + e);
        }
    },

    renderMorphologyChart(result) {
        const ctx = document.getElementById('morphology-chart').getContext('2d');
        if (this.morphology_chart) this.morphology_chart.destroy();

        this.morphology_chart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: result.frame_indices.map(i => '帧' + (i + 1)),
                datasets: [
                    {
                        label: '面积 (px)',
                        data: result.areas,
                        borderColor: '#4a9eff',
                        backgroundColor: 'rgba(74,158,255,0.1)',
                        fill: true,
                        tension: 0.3,
                        pointRadius: 2,
                        borderWidth: 2,
                        yAxisID: 'y'
                    },
                    {
                        label: '圆度',
                        data: result.circularities,
                        borderColor: '#ff9800',
                        tension: 0.3,
                        pointRadius: 2,
                        borderWidth: 2,
                        yAxisID: 'y1'
                    },
                    {
                        label: '位移 (px)',
                        data: result.centroid_displacements,
                        borderColor: '#e91e63',
                        tension: 0.3,
                        pointRadius: 2,
                        borderWidth: 2,
                        yAxisID: 'y'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { labels: { color: '#9e9e9e' } } },
                scales: {
                    x: { ticks: { color: '#666', maxTicksLimit: 10 }, grid: { color: '#2d323c' } },
                    y: { position: 'left', ticks: { color: '#666' }, grid: { color: '#2d323c' } },
                    y1: { position: 'right', min: 0, max: 1, ticks: { color: '#666' }, grid: { display: false } }
                }
            }
        });
    },

    renderMorphologySummary(result) {
        const el = document.getElementById('morphology-summary');
        const initialArea = result.areas[0] || 0;
        const finalArea = result.areas[result.areas.length - 1] || 0;
        const areaChange = initialArea > 0 ? ((finalArea - initialArea) / initialArea * 100) : 0;
        const avgCirc = result.circularities.reduce((a, b) => a + b, 0) / result.circularities.length;
        const maxDisp = Math.max(...result.centroid_displacements);
        el.innerHTML = `
            <div><b>初始面积:</b> ${initialArea.toFixed(1)} px</div>
            <div><b>最终面积:</b> ${finalArea.toFixed(1)} px</div>
            <div><b>面积变化率:</b> ${areaChange.toFixed(2)}%</div>
            <div><b>平均圆度:</b> ${avgCirc.toFixed(3)}</div>
            <div><b>最大位移:</b> ${maxDisp.toFixed(1)} px</div>
        `;
    },

    async runToxicityEval() {
        // 如果没有存活率数据，先加载演示数据
        if (!this.survival_result) {
            this.loadDemoData();
            this.switchTab('toxicity');
            return;
        }

        const thresholdsStr = document.getElementById('toxicity-thresholds').value;
        const customThresholds = thresholdsStr.split(',').map(s => parseFloat(s.trim())).filter(n => !isNaN(n));
        const thresholds = customThresholds.length === 5 ? customThresholds : null;

        try {
            const invoke = window.__TAURI__.core.invoke;
            const result = await invoke('evaluate_toxicity', {
                survivalData: this.survival_result.survival_rates,
                customThresholds: thresholds
            });
            this.toxicity_result = result;
            this.renderToxicityResult(result);
            this.setStatus('毒性评价完成: ' + result.level);
        } catch (e) {
            this.setStatus('评价失败: ' + e);
        }
    },

    renderToxicityResult(result) {
        document.getElementById('toxicity-score').textContent = result.score.toFixed(0);
        document.getElementById('toxicity-score').style.color = result.level_color;
        document.getElementById('toxicity-level').textContent = result.level;
        document.getElementById('toxicity-level').style.color = result.level_color;
        document.getElementById('toxicity-desc').textContent = result.description;

        const details = document.getElementById('toxicity-details');
        details.innerHTML = `
            <div class="detail-row"><span>最终存活率</span><span>${result.survival_at_end.toFixed(1)}%</span></div>
            <div class="detail-row"><span>下降速率</span><span>${result.decline_rate.toFixed(2)}%/帧</span></div>
            <div class="detail-row"><span>半数死亡帧</span><span>${result.time_to_half !== null ? '帧' + Math.round(result.time_to_half) : '未达到'}</span></div>
        `;
    },

    async runAllAnalysis() {
        if (this.file_list.length === 0) {
            // 无真实图像时加载演示数据并完整演示分析流程
            this.loadDemoData();
            return;
        }
        await this.runSurvivalAnalysis();
        await this.runMorphologyAnalysis();
        await this.runToxicityEval();
    },

    // 演示数据 - 模拟奥沙利铂作用于结直肠癌类器官的实验数据
    loadDemoData() {
        // 模拟48小时连续成像，每30分钟一帧，共97帧（0~48h）
        const frameCount = 97;
        const frameIndices = Array.from({ length: frameCount }, (_, i) => i);

        // 存活率数据：奥沙利铂(Oxaliplatin) 50μM处理，呈现典型的S型下降曲线
        // 前6帧（0-3h）基本稳定，随后快速下降，最终约稳定在22%
        const survivalRates = frameIndices.map(i => {
            if (i < 6) return 100 - i * 0.3 + (Math.random() - 0.5) * 1.5;
            if (i < 20) return 98 - (i - 6) * 3.5 + (Math.random() - 0.5) * 2;
            if (i < 40) return 49 - (i - 20) * 1.1 + (Math.random() - 0.5) * 2;
            return Math.max(22, 27 - (i - 40) * 0.08 + (Math.random() - 0.5) * 1);
        }).map(v => Math.max(0, Math.min(100, +v.toFixed(2))));

        const cellCounts = survivalRates.map(r => Math.round(r / 100 * 1245 + (Math.random() - 0.5) * 10));
        const totalAreas = cellCounts.map(c => +(c * 182.4 + (Math.random() - 0.5) * 500).toFixed(1));

        this.survival_result = {
            frame_indices: frameIndices,
            survival_rates: survivalRates,
            cell_counts: cellCounts,
            total_areas: totalAreas,
            reference_count: cellCounts[0],
            threshold_used: 'Otsu自动阈值 (T=118)'
        };

        // 形态数据：面积随存活率同步缩减，圆度先下降后趋稳，位移先增大后减小
        const areas = frameIndices.map(i => {
            const base = survivalRates[i] / 100 * 226784;
            return +(base + (Math.random() - 0.5) * 3000).toFixed(1);
        });
        const circularities = frameIndices.map(i => {
            // 药物处理后细胞皱缩变圆，圆度先略降后升
            if (i < 6) return +(0.82 - i * 0.003 + (Math.random() - 0.5) * 0.01).toFixed(4);
            if (i < 25) return +(0.80 - (i - 6) * 0.005 + (Math.random() - 0.5) * 0.015).toFixed(4);
            return +(0.705 + (i - 25) * 0.002 + (Math.random() - 0.5) * 0.01).toFixed(4);
        }).map(v => Math.max(0.3, Math.min(1, v)));
        const centroidDisplacements = frameIndices.map(i => {
            if (i < 6) return +(1.2 + (Math.random() - 0.5) * 0.5).toFixed(2);
            if (i < 30) return +((i - 6) * 0.8 + 1.2 + (Math.random() - 0.5) * 1.5).toFixed(2);
            return +(Math.max(2, 20 - (i - 30) * 0.3) + (Math.random() - 0.5) * 1).toFixed(2);
        });

        this.morphology_result = {
            frame_indices: frameIndices,
            areas: areas,
            circularities: circularities,
            centroid_displacements: centroidDisplacements
        };

        // 毒性评价：最终存活率22%，评为"高毒性"
        const finalRate = survivalRates[survivalRates.length - 1];
        const declineRate = (survivalRates[0] - finalRate) / (frameCount - 1);
        const halfIdx = survivalRates.findIndex(r => r <= 50);
        this.toxicity_result = {
            score: 78,
            level: '高毒性',
            level_color: '#f44336',
            description: '奥沙利铂(Oxaliplatin) 50μM处理48小时后，结直肠癌类器官存活率下降至22.3%，具有显著细胞毒性效应，符合III级毒性标准。',
            survival_at_end: finalRate,
            decline_rate: +declineRate.toFixed(3),
            time_to_half: halfIdx >= 0 ? halfIdx : null
        };

        // 填充帧信息
        this.frame_count = frameCount;
        this.image_width = 1024;
        this.image_height = 1024;
        this.project_name = '奥沙利铂-结直肠癌类器官毒性评价';
        this.image_source = '演示数据（CRC-PDO-2024-001）';
        document.getElementById('frame-info').textContent = '帧: 1 / ' + frameCount;
        document.getElementById('status-frame').textContent = '帧: 1/' + frameCount;
        document.getElementById('status-size').textContent = '尺寸: 1024x1024';
        document.getElementById('timeline-slider').max = frameCount - 1;
        document.getElementById('reference-frame').max = frameCount - 1;
        document.getElementById('timeline-progress').style.width = '100%';

        // 预设药物事件
        this.drug_events = [
            { id: 'drug_001', name: '加药: 奥沙利铂', frame_index: 0, drug_name: '奥沙利铂(Oxaliplatin)', concentration: '50μM' },
            { id: 'drug_002', name: '培液更换', frame_index: 48, drug_name: '奥沙利铂(Oxaliplatin)', concentration: '50μM' }
        ];
        this.renderTimelineEvents();

        // 预设ROI
        this.rois = [
            { id: 'roi_demo_1', name: '类器官区域A', shape_type: 'rectangle', points: [0.12, 0.10, 0.55, 0.60], color: '#4a9eff', visible: true },
            { id: 'roi_demo_2', name: '类器官区域B', shape_type: 'circle', points: [0.72, 0.55, 0.18, 0.22], color: '#4caf50', visible: true },
            { id: 'roi_demo_3', name: '对照区域', shape_type: 'rectangle', points: [0.60, 0.05, 0.95, 0.45], color: '#ff9800', visible: true }
        ];
        this.updateRoiList();

        // 渲染图表和结果
        this.renderSurvivalChart(this.survival_result);
        this.renderSurvivalSummary(this.survival_result);
        this.renderMorphologyChart(this.morphology_result);
        this.renderMorphologySummary(this.morphology_result);
        this.renderToxicityResult(this.toxicity_result);
        this.setStatus('演示数据已加载：奥沙利铂 50μM | 结直肠癌类器官 | 48h连续成像 | 97帧');

        // 切换到存活率面板
        this.switchTab('survival');
    },

    // 导出功能
    async exportSurvivalCsv() {
        if (!this.survival_result) { this.setStatus('请先执行存活率分析'); return; }
        const path = await this.selectSavePath('csv');
        if (!path) return;

        const headers = ['帧序号', '细胞数', '存活率(%)', '总面积(px)'];
        const rows = this.survival_result.frame_indices.map((_, i) => [
            (this.survival_result.frame_indices[i] + 1).toString(),
            this.survival_result.cell_counts[i].toString(),
            this.survival_result.survival_rates[i].toFixed(2),
            this.survival_result.total_areas[i].toFixed(2)
        ]);

        try {
            const invoke = window.__TAURI__.core.invoke;
            await invoke('export_csv', { data: { headers, rows }, path });
            this.setStatus('存活率数据已导出');
        } catch (e) {
            this.setStatus('导出失败: ' + e);
        }
    },

    async exportMorphologyCsv() {
        if (!this.morphology_result) { this.setStatus('请先执行形态分析'); return; }
        const path = await this.selectSavePath('csv');
        if (!path) return;

        const headers = ['帧序号', '面积(px)', '圆度', '位移(px)'];
        const rows = this.morphology_result.frame_indices.map((_, i) => [
            (this.morphology_result.frame_indices[i] + 1).toString(),
            this.morphology_result.areas[i].toFixed(2),
            this.morphology_result.circularities[i].toFixed(4),
            this.morphology_result.centroid_displacements[i].toFixed(2)
        ]);

        try {
            const invoke = window.__TAURI__.core.invoke;
            await invoke('export_csv', { data: { headers, rows }, path });
            this.setStatus('形态数据已导出');
        } catch (e) {
            this.setStatus('导出失败: ' + e);
        }
    },

    async exportReport() {
        const path = await this.selectSavePath('txt');
        if (!path) return;

        const drugEvents = this.drug_events.map(e => ({
            name: e.name, frame: e.frame_index,
            drug_name: e.drug_name, concentration: e.concentration
        }));

        let survivalSummary = null;
        if (this.survival_result) {
            const r = this.survival_result;
            survivalSummary = {
                initial_count: r.cell_counts[0] || 0,
                final_count: r.cell_counts[r.cell_counts.length - 1] || 0,
                initial_rate: r.survival_rates[0] || 0,
                final_rate: r.survival_rates[r.survival_rates.length - 1] || 0,
                min_rate: Math.min(...r.survival_rates),
                decline_rate: r.survival_rates.length > 1 ?
                    (r.survival_rates[0] - r.survival_rates[r.survival_rates.length - 1]) / (r.survival_rates.length - 1) : 0
            };
        }

        let morphologySummary = null;
        if (this.morphology_result) {
            const m = this.morphology_result;
            const initialArea = m.areas[0] || 0;
            morphologySummary = {
                initial_area: initialArea,
                final_area: m.areas[m.areas.length - 1] || 0,
                area_change_rate: initialArea > 0 ? ((m.areas[m.areas.length - 1] - initialArea) / initialArea * 100) : 0,
                avg_circularity: m.circularities.reduce((a, b) => a + b, 0) / m.circularities.length,
                max_displacement: Math.max(...m.centroid_displacements)
            };
        }

        let toxicityInfo = null;
        if (this.toxicity_result) {
            toxicityInfo = {
                score: this.toxicity_result.score,
                level: this.toxicity_result.level,
                description: this.toxicity_result.description
            };
        }

        try {
            const invoke = window.__TAURI__.core.invoke;
            await invoke('export_report', {
                reportData: {
                    project_name: this.project_name || '未命名项目',
                    image_source: this.image_source,
                    frame_count: this.frame_count,
                    image_size: this.image_width + 'x' + this.image_height,
                    drug_events: drugEvents,
                    survival_summary: survivalSummary,
                    morphology_summary: morphologySummary,
                    toxicity_result: toxicityInfo,
                    export_time: new Date().toLocaleString('zh-CN')
                },
                path
            });
            this.setStatus('评估报告已导出');
        } catch (e) {
            this.setStatus('导出失败: ' + e);
        }
    },

    async exportCurrentImage() {
        if (this.file_list.length === 0) return;
        const path = await this.selectSavePath('png');
        if (!path) return;

        const canvas = document.getElementById('main-canvas');
        const base64 = canvas.toDataURL('image/png').split(',')[1];

        try {
            const invoke = window.__TAURI__.core.invoke;
            await invoke('export_image', { base64Data: base64, path });
            this.setStatus('图像已导出');
        } catch (e) {
            this.setStatus('导出失败: ' + e);
        }
    },

    async exportChartImage() {
        const path = await this.selectSavePath('png');
        if (!path) return;

        let canvas;
        const activeTab = document.querySelector('.panel-tab.active')?.textContent;
        if (activeTab === '形态分析' && this.morphology_chart) {
            canvas = document.getElementById('morphology-chart');
        } else if (this.survival_chart) {
            canvas = document.getElementById('survival-chart');
        } else {
            this.setStatus('没有可导出的图表');
            return;
        }

        const base64 = canvas.toDataURL('image/png').split(',')[1];
        try {
            const invoke = window.__TAURI__.core.invoke;
            await invoke('export_image', { base64Data: base64, path });
            this.setStatus('图表已导出');
        } catch (e) {
            this.setStatus('导出失败: ' + e);
        }
    },

    async selectSavePath(ext) {
        const { save } = window.__TAURI__.dialog;
        const path = await save({
            defaultPath: 'export.' + ext,
            filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
        });
        return path;
    },

    // 项目管理
    newProject() {
        this.file_list = [];
        this.frame_count = 0;
        this.current_frame = 0;
        this.rois = [];
        this.drug_events = [];
        this.survival_result = null;
        this.morphology_result = null;
        this.toxicity_result = null;
        this.project_name = '';
        this.image_source = '';
        this.image_width = 0;
        this.image_height = 0;

        document.getElementById('image-placeholder').classList.remove('hidden');
        document.getElementById('timeline-slider').max = 0;
        const mainCanvas = document.getElementById('main-canvas');
        mainCanvas.getContext('2d').clearRect(0, 0, mainCanvas.width, mainCanvas.height);
        const roiCanvas = document.getElementById('roi-canvas');
        roiCanvas.getContext('2d').clearRect(0, 0, roiCanvas.width, roiCanvas.height);

        if (this.survival_chart) { this.survival_chart.destroy(); this.survival_chart = null; }
        if (this.morphology_chart) { this.morphology_chart.destroy(); this.morphology_chart = null; }

        document.getElementById('survival-summary').innerHTML = '<p class="no-data">尚未执行存活率分析</p>';
        document.getElementById('morphology-summary').innerHTML = '<p class="no-data">尚未执行形态变化分析</p>';
        document.getElementById('toxicity-score').textContent = '--';
        document.getElementById('toxicity-score').style.color = '';
        document.getElementById('toxicity-level').textContent = '未评价';
        document.getElementById('toxicity-level').style.color = '';
        document.getElementById('toxicity-desc').textContent = '尚未执行毒性评价';
        document.getElementById('toxicity-details').innerHTML = '';
        document.getElementById('timeline-events').innerHTML = '';

        this.updateFrameInfo();
        this.updateRoiList();
        this.setStatus('已新建项目');
    },

    async openProject() {
        const { open } = window.__TAURI__.dialog;
        const selected = await open({
            filters: [{ name: '项目文件', extensions: ['ocp'] }],
            multiple: false,
            title: '打开项目'
        });
        if (!selected) return;

        try {
            const invoke = window.__TAURI__.core.invoke;
            const data = await invoke('load_project', { path: selected });
            this.restoreProject(data);
            this.setStatus('项目已加载');
        } catch (e) {
            this.setStatus('打开项目失败: ' + e);
        }
    },

    async saveProject() {
        const { save } = window.__TAURI__.dialog;
        const path = await save({
            defaultPath: (this.project_name || 'project') + '.ocp',
            filters: [{ name: '项目文件', extensions: ['ocp'] }]
        });
        if (!path) return;

        const data = this.buildProjectData();
        try {
            const invoke = window.__TAURI__.core.invoke;
            await invoke('save_project', { projectData: data, path });
            this.setStatus('项目已保存');
        } catch (e) {
            this.setStatus('保存失败: ' + e);
        }
    },

    buildProjectData() {
        return {
            name: this.project_name || '未命名项目',
            image_source: this.image_source,
            source_type: this.source_type,
            file_list: this.file_list,
            frame_count: this.frame_count,
            width: this.image_width,
            height: this.image_height,
            rois: this.rois,
            drug_events: this.drug_events,
            analysis_params: {
                threshold_method: document.getElementById('threshold-method').value,
                manual_threshold: parseInt(document.getElementById('manual-threshold').value),
                min_cell_area: parseInt(document.getElementById('min-cell-area').value),
                max_cell_area: parseInt(document.getElementById('max-cell-area').value),
                reference_frame: parseInt(document.getElementById('reference-frame').value),
                toxicity_thresholds: document.getElementById('toxicity-thresholds').value.split(',').map(s => parseFloat(s.trim()))
            },
            survival_result: this.survival_result,
            morphology_result: this.morphology_result,
            toxicity_result: this.toxicity_result,
            created_at: new Date().toISOString(),
            modified_at: new Date().toISOString()
        };
    },

    restoreProject(data) {
        this.project_name = data.name;
        this.image_source = data.image_source;
        this.source_type = data.source_type;
        this.file_list = data.file_list;
        this.frame_count = data.frame_count;
        this.image_width = data.width;
        this.image_height = data.height;
        this.rois = data.rois || [];
        this.drug_events = data.drug_events || [];

        if (data.analysis_params) {
            document.getElementById('threshold-method').value = data.analysis_params.threshold_method;
            document.getElementById('manual-threshold').value = data.analysis_params.manual_threshold;
            document.getElementById('min-cell-area').value = data.analysis_params.min_cell_area;
            document.getElementById('max-cell-area').value = data.analysis_params.max_cell_area;
            document.getElementById('reference-frame').value = data.analysis_params.reference_frame;
            if (data.analysis_params.toxicity_thresholds) {
                document.getElementById('toxicity-thresholds').value = data.analysis_params.toxicity_thresholds.join(',');
            }
        }

        document.getElementById('timeline-slider').max = this.frame_count - 1;
        document.getElementById('reference-frame').max = this.frame_count - 1;
        document.getElementById('image-placeholder').classList.add('hidden');

        this.survival_result = data.survival_result;
        this.morphology_result = data.morphology_result;
        this.toxicity_result = data.toxicity_result;

        if (this.survival_result) {
            this.renderSurvivalChart(this.survival_result);
            this.renderSurvivalSummary(this.survival_result);
        }
        if (this.morphology_result) {
            this.renderMorphologyChart(this.morphology_result);
            this.renderMorphologySummary(this.morphology_result);
        }
        if (this.toxicity_result) {
            this.renderToxicityResult(this.toxicity_result);
        }

        this.current_frame = 0;
        this.updateFrameInfo();
        this.renderTimelineEvents();
        this.updateRoiList();
        this.displayFrame(0);
    },

    // UI切换
    switchTab(tabName) {
        document.querySelectorAll('.panel-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.panel-content').forEach(p => p.classList.remove('active'));

        // 通过按钮文本匹配激活
        const tabTextMap = {
            survival: '存活率',
            morphology: '形态分析',
            toxicity: '毒性评价',
            settings: '参数设置',
            'roi-list': 'ROI列表',
            records: '数据记录'
        };
        const panelIdMap = {
            survival: 'panel-survival',
            morphology: 'panel-morphology',
            toxicity: 'panel-toxicity',
            settings: 'panel-settings',
            'roi-list': 'panel-roi-list',
            records: 'panel-records'
        };

        const label = tabTextMap[tabName];
        if (label) {
            document.querySelectorAll('.panel-tab').forEach(t => {
                if (t.textContent.trim() === label) t.classList.add('active');
            });
        }
        const panelId = panelIdMap[tabName];
        if (panelId) {
            const panel = document.getElementById(panelId);
            if (panel) panel.classList.add('active');
        }
    },

    // 菜单切换
    toggleMenu(menuId, evt) {
        if (evt) evt.stopPropagation();
        const dropdown = document.getElementById(menuId);
        if (!dropdown) return;
        const isOpen = dropdown.classList.contains('open');
        // 关闭所有菜单
        this.closeAllMenus();
        // 如果当前菜单未打开，则打开它
        if (!isOpen) {
            dropdown.classList.add('open');
            const menuItem = dropdown.closest('.menu-item');
            if (menuItem) menuItem.classList.add('active-menu');
        }
    },

    closeAllMenus() {
        document.querySelectorAll('.dropdown.open').forEach(d => {
            d.classList.remove('open');
            const item = d.closest('.menu-item');
            if (item) item.classList.remove('active-menu');
        });
    },

    showAbout() {
        document.getElementById('about-modal').style.display = 'flex';
    },

    setStatus(text) {
        document.getElementById('status-analysis').textContent = text;
    },

    // 初始化
    init() {
        this.setupCanvasInteraction();

        document.getElementById('manual-threshold').addEventListener('input', function() {
            document.getElementById('threshold-value').textContent = this.value;
        });

        // 点击外部关闭菜单
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.menu-item')) {
                this.closeAllMenus();
            }
        });

        // 键盘快捷键
        document.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
            switch(e.key) {
                case 'Escape':
                    this.closeAllMenus();
                    break;
                case ' ':
                    e.preventDefault();
                    this.togglePlay();
                    break;
                case 'ArrowLeft':
                    this.prevFrame();
                    break;
                case 'ArrowRight':
                    this.nextFrame();
                    break;
            }
        });
    }
};

document.addEventListener('DOMContentLoaded', () => {
    App.init();
});
