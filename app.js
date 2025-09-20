// SmartVibeTodo - 共有同期版（seed対応 / Realtime / Undo など）
class SmartVibeTodo {
    constructor() {
      this.tasks = [];
      this.currentTab = 'shopping';
      this.storageKey = 'svt_v1';
      this.isComposing = false;
      this.subtaskStates = {};
      this.completedStates = {};
      this.editingTaskId = null;
      this.addingSubtaskToTaskId = null;
      this.lastAction = null;
  
      // Supabase
      this.supabase = null;
      this.shareIds = {};          // タブ -> shareId
      this.isSharedMode = false;   // 共有URLで起動しているか
      this.realtimeChannel = null;
  
      this.init();
    }
  
    // ===== 初期化 =====
    init() {
      this.initSupabase();
      this.load();
      this.loadShareIds();
      this.handleUrlParams();
      this.bindEvents();
      this.render();
      this.updateTopTask();
      this.updateSharePills();
      console.log('[state] tab=', this.currentTab);
    }
  
    // Supabase初期化
    initSupabase() {
      const supabaseUrl = window.SUPABASE_URL || 'https://your-project.supabase.co';
      const supabaseKey = window.SUPABASE_ANON_KEY || 'your-anon-key';
      if (supabaseUrl !== 'https://your-project.supabase.co' && supabaseKey !== 'your-anon-key') {
        this.supabase = supabase.createClient(supabaseUrl, supabaseKey);
      }
    }
  
    // ===== URLパラメータ =====
    handleUrlParams() {
      const urlParams = new URLSearchParams(window.location.search);
      const shareId = urlParams.get('share');
      const tab = urlParams.get('tab');
      if (shareId && tab) {
        this.isSharedMode = true;
        this.shareIds[tab] = shareId;
        this.currentTab = tab;
        this.loadSharedData(shareId, tab);
      }
    }
  
    // ===== イベント =====
    bindEvents() {
      // タブ切り替え
      document.querySelectorAll('.tab').forEach(tab => {
        tab.addEventListener('click', (e) => this.switchTab(e.target.dataset.tab));
      });
  
      // インライン入力
      this.bindInlineInputEvents();
  
      // Share / Export / Import
      document.getElementById('shareBtn').addEventListener('click', () => this.handleShare());
      document.getElementById('exportBtn').addEventListener('click', () => this.exportData());
      document.getElementById('importBtn').addEventListener('click', () => {
        document.getElementById('importFile').click();
      });
      document.getElementById('importFile').addEventListener('change', (e) => {
        this.importData(e.target.files[0]);
      });
  
      // キーボードショートカット
      this.bindKeyboardShortcuts();
  
      // クイック入力とUndo
      this.bindQuickInputAndUndo();
    }
  
    bindKeyboardShortcuts() {
      document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          this.switchTabWithKeyboard(e.key === 'ArrowRight' ? 'next' : 'prev');
        }
      });
    }
  
    switchTabWithKeyboard(direction) {
      const tabs = ['shopping', 'work', 'thisWeek', 'thisMonth'];
      const idx = tabs.indexOf(this.currentTab);
      const newIdx = direction === 'next' ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
      this.switchTab(tabs[newIdx]);
    }
  
    bindQuickInputAndUndo() {
      // "/" でクイック入力へ
      window.addEventListener('keydown', (e) => {
        if (e.key === '/' && !this.isComposing) {
          const t = e.target;
          const isInput = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.contentEditable === 'true';
          if (!isInput) {
            e.preventDefault();
            this.focusQuickInput();
          }
        }
        // Undo
        if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey) {
          e.preventDefault();
          this.undo();
        }
      });
      document.getElementById('undoBtn').addEventListener('click', () => this.undo());
    }
  
    focusQuickInput() {
      const input = document.getElementById('quickTaskTitle');
      if (input) {
        input.focus();
        this.announce('クイック入力に移動');
      }
    }
  
    announce(msg) {
      const el = document.getElementById('announcements');
      if (el) el.textContent = msg;
    }
  
    showToast(msg) {
      const toast = document.getElementById('toast');
      if (!toast) return;
      toast.textContent = msg;
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), 2000);
    }
  
    // ===== Undo =====
    undo() {
      if (!this.lastAction) return;
      try {
        this.executeUndo(this.lastAction);
        this.lastAction = null;
        this.updateUndoButton();
        this.showToast('直前の操作を元に戻しました');
        this.save();
        this.render();
        this.updateTopTask();
      } catch (e) {
        console.error('Undo failed:', e);
      }
    }
  
    executeUndo(action) {
      switch (action.type) {
        case 'addTask':
          this.tasks = this.tasks.filter(t => t.id !== action.payload.task.id);
          break;
        case 'toggleDone': {
          const t = this.tasks.find(tt => tt.id === action.payload.taskId);
          if (t) { t.done = action.payload.prevDone; t.updatedAt = Date.now(); }
          break;
        }
        case 'editTitle': {
          const t = this.tasks.find(tt => tt.id === action.payload.taskId);
          if (t) { t.title = action.payload.prevTitle; t.updatedAt = Date.now(); }
          break;
        }
        case 'addSubtasks': {
          const t = this.tasks.find(tt => tt.id === action.payload.taskId);
          if (t) {
            t.subtasks = t.subtasks.filter(s => !action.payload.subtaskIds.includes(s.id));
            t.updatedAt = Date.now();
          }
          break;
        }
        case 'toggleSubtaskDone': {
          const t = this.tasks.find(tt => tt.id === action.payload.taskId);
          if (t) {
            const s = t.subtasks.find(ss => ss.id === action.payload.subtaskId);
            if (s) { s.done = action.payload.prevDone; t.updatedAt = Date.now(); }
          }
          break;
        }
      }
    }
  
    updateUndoButton() {
      const btn = document.getElementById('undoBtn');
      if (btn) btn.style.display = this.lastAction ? 'block' : 'none';
    }
  
    // ===== 入力系 =====
    bindInlineInputEvents() {
      const titleInput = document.getElementById('quickTaskTitle');
      const addBtn = document.getElementById('quickTaskAdd');
      const subtasksText = document.getElementById('quickTaskSubtasksText');
  
      titleInput.addEventListener('compositionstart', () => (this.isComposing = true));
      titleInput.addEventListener('compositionend', () => (this.isComposing = false));
  
      titleInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !this.isComposing) { e.preventDefault(); this.addQuickTask(); }
      });
      titleInput.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') { e.preventDefault(); this.showDetailsAndFocusSubtasks(); }
      });
      addBtn.addEventListener('click', () => this.addQuickTask());
      subtasksText.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !this.isComposing) { e.preventDefault(); this.addQuickTask(); }
      });
      titleInput.addEventListener('focus', () => this.showDetailsArea());
    }
  
    showDetailsArea() {
      const details = document.getElementById('quickTaskDetails');
      if (details.style.display === 'none') details.style.display = 'block';
    }
    showDetailsAndFocusSubtasks() {
      this.showDetailsArea();
      setTimeout(() => document.getElementById('quickTaskSubtasksText').focus(), 10);
    }
  
    // ===== タブ =====
    switchTab(tab) {
      this.currentTab = tab;
      document.querySelectorAll('.tab').forEach(t => {
        t.classList.remove('active'); t.setAttribute('aria-selected', 'false');
      });
      const active = document.querySelector(`[data-tab="${tab}"]`);
      if (active) { active.classList.add('active'); active.setAttribute('aria-selected', 'true'); }
      this.render();
      this.updateTopTask();
      console.log('[state] tab=', this.currentTab);
    }
  
    // ===== タスク追加 =====
    addQuickTask() {
      const title = document.getElementById('quickTaskTitle').value.trim();
      if (!title) return;
  
      const priVal = document.getElementById('quickTaskPriority').value;
      const priority = priVal ? parseInt(priVal) : null;
      const due = document.getElementById('quickTaskDue').value;
      const subtasksText = document.getElementById('quickTaskSubtasksText').value.trim();
  
      const subtasks = subtasksText
        ? subtasksText.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 10).map(t => ({
            id: this.generateId(), title: t, done: false
          }))
        : [];
  
      const task = {
        id: this.generateId(),
        title,
        tab: this.currentTab,
        priority,
        due: due ? new Date(due).getTime() : null,
        subtasks,
        done: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
  
      this.lastAction = { type: 'addTask', payload: { task: { ...task } } };
  
      const currentTabTasks = this.tasks.filter(t => t.tab === this.currentTab);
      const otherTabTasks = this.tasks.filter(t => t.tab !== this.currentTab);
      this.tasks = [task, ...currentTabTasks, ...otherTabTasks];
  
      this.save(); this.render(); this.updateTopTask(); this.updateUndoButton();
  
      if (this.isSharedMode && this.shareIds[this.currentTab]) {
        this.syncTaskToSupabase(task);
      }
  
      this.resetQuickInput();
      console.log('[ui] add');
    }
  
    resetQuickInput() {
      document.getElementById('quickTaskTitle').value = '';
      document.getElementById('quickTaskDue').value = '';
      document.getElementById('quickTaskSubtasksText').value = '';
      document.getElementById('quickTaskDetails').style.display = 'none';
      document.getElementById('quickTaskTitle').focus();
    }
  
    // ===== 完了切替 =====
    toggleTaskDone(taskId) {
      const t = this.tasks.find(x => x.id === taskId);
      if (!t) return;
      this.lastAction = { type: 'toggleDone', payload: { taskId, prevDone: t.done } };
      t.done = !t.done; t.updatedAt = Date.now();
      this.save(); this.render(); this.updateTopTask(); this.updateUndoButton();
      if (this.isSharedMode && this.shareIds[this.currentTab]) this.syncTaskUpdateToSupabase(t);
    }
  
    toggleSubtaskDone(taskId, subtaskId) {
      const t = this.tasks.find(x => x.id === taskId);
      if (!t) return;
      const s = t.subtasks.find(xx => xx.id === subtaskId);
      if (!s) return;
  
      this.lastAction = { type: 'toggleSubtaskDone', payload: { taskId, subtaskId, prevDone: s.done } };
      s.done = !s.done; t.updatedAt = Date.now();
      if (t.subtasks.length > 0 && t.subtasks.every(ss => ss.done)) t.done = true;
      this.save(); this.render(); this.updateTopTask(); this.updateUndoButton();
      if (this.isSharedMode && this.shareIds[this.currentTab]) this.syncSubtaskUpdateToSupabase(taskId, s);
    }
  
    // ===== 編集／サブタスク追加 =====
    startEditTask(taskId) {
      this.editingTaskId = taskId;
      this.render();
      setTimeout(() => {
        const input = document.querySelector('.task-title-input');
        if (input) { input.focus(); input.select(); }
      }, 10);
    }
    handleTaskTitleKeydown(e, taskId) {
      if (e.key === 'Enter') { e.preventDefault(); this.saveEditTask(taskId, e.target.value); }
      else if (e.key === 'Escape') { e.preventDefault(); this.cancelEditTask(); }
    }
    saveEditTask(taskId, newTitle) {
      const t = this.tasks.find(x => x.id === taskId);
      if (t && newTitle.trim()) {
        this.lastAction = { type: 'editTitle', payload: { taskId, prevTitle: t.title } };
        t.title = newTitle.trim(); t.updatedAt = Date.now();
        this.save(); this.render(); this.updateTopTask(); this.updateUndoButton();
        if (this.isSharedMode && this.shareIds[this.currentTab]) this.syncTaskUpdateToSupabase(t);
      }
      this.editingTaskId = null;
    }
    cancelEditTask() { this.editingTaskId = null; this.render(); }
  
    startAddSubtask(taskId) {
      this.addingSubtaskToTaskId = taskId;
      this.render();
      setTimeout(() => {
        const ta = document.querySelector('.add-subtask-input textarea');
        if (ta) ta.focus();
      }, 10);
    }
    handleAddSubtaskKeydown(e, taskId) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.startAddSubtask(taskId); }
    }
    handleAddSubtaskInputKeydown(e, taskId) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !this.isComposing) {
        e.preventDefault(); this.addSubtaskToTask(taskId, e.target.value);
      } else if (e.key === 'Escape') {
        e.preventDefault(); this.cancelAddSubtask();
      }
    }
    addSubtaskToTask(taskId, text) {
      const t = this.tasks.find(x => x.id === taskId);
      if (t && text.trim()) {
        const titles = text.split('\n').map(l => l.trim()).filter(Boolean);
        const newSubs = [];
        titles.forEach(tt => {
          const s = { id: this.generateId(), title: tt, done: false };
          t.subtasks.push(s); newSubs.push(s);
        });
        this.lastAction = { type: 'addSubtasks', payload: { taskId, subtaskIds: newSubs.map(s => s.id) } };
        t.updatedAt = Date.now();
        this.save(); this.render(); this.updateTopTask(); this.updateUndoButton();
        if (this.isSharedMode && this.shareIds[this.currentTab]) this.syncSubtasksToSupabase(taskId, newSubs);
      }
      this.addingSubtaskToTaskId = null;
    }
    cancelAddSubtask() { this.addingSubtaskToTaskId = null; this.render(); }
  
    // ===== レンダリング =====
    render() {
      const taskList = document.getElementById('taskList');
      const currentTasks = this.tasks.filter(t => t.tab === this.currentTab && !t.done);
      const completedTasks = this.tasks.filter(t => t.tab === this.currentTab && t.done);
  
      document.getElementById('inlineInput').style.display = 'block';
  
      let html = '';
      if (currentTasks.length === 0) {
        html += `
          <div class="empty-state">
            <div class="empty-state-icon">📝</div>
            <div class="empty-state-text">タスクがありません</div>
            <div class="empty-state-subtext">新しいタスクを追加してください</div>
          </div>`;
      } else {
        html += currentTasks.map(t => this.renderTaskItem(t)).join('');
      }
      if (completedTasks.length > 0) {
        const show = this.completedStates[this.currentTab] !== false;
        html += this.renderCompletedSection(completedTasks, show);
      }
      taskList.innerHTML = html;
    }
  
    renderTaskItem(task) {
      const expanded = this.subtaskStates[task.id] !== false;
      const isEditing = this.editingTaskId === task.id;
      const isAddingSub = this.addingSubtaskToTaskId === task.id;
      return `
        <div class="task-item ${task.done ? 'done' : ''}">
          <input type="checkbox" class="task-checkbox" ${task.done ? 'checked' : ''}
                 onchange="app.toggleTaskDone('${task.id}')" aria-label="タスク完了">
          <div class="task-content">
            ${isEditing ? this.renderTaskTitleInput(task) : this.renderTaskTitleDisplay(task)}
            <div class="task-badges">
              ${task.priority ? `<span class="task-badge badge-priority-${task.priority}">${task.priority}</span>` : ''}
              ${task.due ? `<span class="task-badge badge-due ${this.isOverdue(task.due) ? 'overdue' : ''}">${this.formatDueDate(task.due)}</span>` : ''}
            </div>
          </div>
        </div>
        ${task.subtasks.length > 0 ? this.renderSubtasks(task, expanded) : ''}
        ${isAddingSub ? this.renderAddSubtaskInput(task) : ''}`;
    }
  
    renderTaskTitleDisplay(task) {
      return `
        <div class="task-title task-title-editable" onclick="app.startEditTask('${task.id}')" title="クリックして編集">
          ${this.escapeHtml(task.title)}
        </div>
        <div class="add-subtask-link" onclick="app.startAddSubtask('${task.id}')"
             onkeydown="app.handleAddSubtaskKeydown(event, '${task.id}')" tabindex="0" role="button"
             aria-label="サブタスクを追加">＋サブタスクを追加…</div>`;
    }
    renderTaskTitleInput(task) {
      return `
        <input type="text" class="task-title-input" value="${this.escapeHtml(task.title)}"
               onkeydown="app.handleTaskTitleKeydown(event, '${task.id}')" onblur="app.cancelEditTask()"
               aria-label="タスクタイトルを編集" role="textbox">
        <span class="sr-only">編集中</span>`;
    }
    renderAddSubtaskInput(task) {
      return `
        <div class="add-subtask-input">
          <textarea placeholder="サブタスクを入力...&#10;複数行で入力できます"
                    onkeydown="app.handleAddSubtaskInputKeydown(event, '${task.id}')" onblur="app.cancelAddSubtask()"
                    aria-label="サブタスクを入力" rows="2"></textarea>
        </div>`;
    }
    renderSubtasks(task, isExpanded) {
      const toggleText = isExpanded ? 'サブタスクを隠す' : 'サブタスクを表示';
      return `
        <div class="task-subtasks">
          <button class="subtask-toggle" onclick="app.toggleSubtasks('${task.id}')">${toggleText} (${task.subtasks.length}件)</button>
          ${isExpanded ? `<div class="subtask-list">
            ${task.subtasks.map(s => `
              <div class="subtask ${s.done ? 'done' : ''}">
                <input type="checkbox" class="subtask-checkbox" ${s.done ? 'checked' : ''}
                       onchange="app.toggleSubtaskDone('${task.id}', '${s.id}')" aria-label="サブタスク完了">
                <span class="subtask-title">${this.escapeHtml(s.title)}</span>
              </div>`).join('')}
          </div>` : ''}
        </div>`;
    }
    renderCompletedSection(list, isVisible) {
      const toggleText = isVisible ? '完了済みを隠す' : '完了済みを表示';
      return `
        <div class="completed-section">
          <div class="completed-header">
            <span class="completed-title">完了済み (${list.length}件)</span>
            <button class="completed-toggle" onclick="app.toggleCompletedSection()">${toggleText}</button>
          </div>
          <div class="completed-list ${isVisible ? 'show' : ''}">
            ${list.map(t => this.renderCompletedTaskItem(t)).join('')}
          </div>
        </div>`;
    }
    renderCompletedTaskItem(task) {
      return `
        <div class="task-item completed-task">
          <input type="checkbox" class="task-checkbox" checked
                 onchange="app.toggleTaskDone('${task.id}')" aria-label="タスク完了">
          <div class="task-content">
            <div class="task-title">${this.escapeHtml(task.title)}</div>
            <div class="task-badges">
              ${task.priority > 1 ? `<span class="task-badge badge-priority-${task.priority}">${task.priority}</span>` : ''}
              ${task.due ? `<span class="task-badge badge-due ${this.isOverdue(task.due) ? 'overdue' : ''}">${this.formatDueDate(task.due)}</span>` : ''}
            </div>
          </div>
        </div>`;
    }
  
    // ===== Top1 =====
    updateTopTask() {
      const t = this.pickTopOne();
      const title = document.getElementById('topTaskTitle');
      const btn = document.getElementById('topTaskComplete');
      if (t) { title.textContent = t.title; btn.style.display = 'inline-block'; btn.onclick = () => this.toggleTaskDone(t.id); }
      else { title.textContent = 'タスクを追加してください'; btn.style.display = 'none'; }
    }
    pickTopOne() {
      const list = this.tasks.filter(t => t.tab === this.currentTab && !t.done);
      if (list.length === 0) return null;
      const now = Date.now();
      const scored = list.map(t => {
        let score = t.priority || 0;
        if (t.tab === 'shopping' || t.tab === 'work') score += 1;
        if (t.due) {
          const d = Math.ceil((t.due - now) / (1000*60*60*24));
          if (d <= 0) score += 3; else if (d <= 1) score += 2; else if (d <= 3) score += 1;
        }
        const hours = (now - t.createdAt) / (1000*60*60);
        if (hours <= 24) score += 1;
        return { t, score };
      });
      scored.sort((a,b) => a.score!==b.score ? b.score-a.score : a.t.createdAt-b.t.createdAt);
      return scored[0].t;
    }
  
    // ===== 保存/読込 =====
    save() { try { localStorage.setItem(this.storageKey, JSON.stringify(this.tasks)); } catch(e){ console.error(e);} }
    load() { try { const d = localStorage.getItem(this.storageKey); this.tasks = d ? JSON.parse(d) : []; } catch(e){ console.error(e); this.tasks=[]; } }
  
    exportData() {
      const data = { version:'1.0', exportDate:new Date().toISOString(), tasks:this.tasks };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = `smartvibe-todo-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    }
    importData(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = JSON.parse(e.target.result);
          if (data.tasks && Array.isArray(data.tasks)) {
            this.tasks = data.tasks; this.save(); this.render(); this.updateTopTask(); alert('データをインポートしました');
          } else { alert('無効なデータ形式です'); }
        } catch (err) { console.error('インポートエラー:', err); alert('ファイルの読み込みに失敗しました'); }
      };
      reader.readAsText(file);
    }
  
    // ===== 共有（Share） =====
    async handleShare() {
      if (!this.supabase) { alert('Supabaseが設定されていません。SUPABASE_URLとSUPABASE_ANON_KEYを設定してください。'); return; }
      try {
        let shareId = this.shareIds[this.currentTab];
        if (!shareId) {
          const { data, error } = await this.supabase.from('shared_tabs').insert({ tab: this.currentTab }).select('share_id').single();
          if (error) throw error;
          shareId = data.share_id;
          this.shareIds[this.currentTab] = shareId;
          this.saveShareIds();
  
          // ★ 共有タブの既存データを一気に seed
          await this.pushCurrentTabToSupabase();
        }
  
        // 招待URLをコピー
        const shareUrl = `${window.location.origin}${window.location.pathname}?share=${shareId}&tab=${this.currentTab}`;
        await navigator.clipboard.writeText(shareUrl);
        this.showToast('リンクをコピーしました');
        this.updateSharePills();
      } catch (e) {
        console.error('共有エラー:', e);
        alert('共有に失敗しました: ' + e.message);
      }
    }
  
    // ★ 現在タブの全タスク/サブタスクを upsert（初回seed用）
    async pushCurrentTabToSupabase() {
      if (!this.supabase) return;
      const tab = this.currentTab;
      const shareId = this.shareIds[tab];
      if (!shareId) return;
  
      const tasks = this.tasks.filter(t => t.tab === tab);
      if (tasks.length === 0) return;
  
      const upsertTasks = tasks.map(t => ({
        id: t.id,
        share_id: shareId,
        tab: t.tab,
        title: t.title,
        priority: t.priority,
        due_date: t.due ? new Date(t.due).toISOString() : null,
        done: t.done,
        created_at: new Date(t.createdAt).toISOString(),
        updated_at: new Date(t.updatedAt).toISOString()
      }));
      const { error: taskErr } = await this.supabase.from('shared_tasks').upsert(upsertTasks, { onConflict: 'id' });
      if (taskErr) { console.error('push tasks error:', taskErr); return; }
  
      const allSubs = tasks.flatMap(t => (t.subtasks || []).map(s => ({
        id: s.id, share_id: shareId, task_id: t.id, title: s.title, done: s.done
      })));
      if (allSubs.length > 0) {
        const { error: subsErr } = await this.supabase.from('shared_subtasks').upsert(allSubs, { onConflict: 'id' });
        if (subsErr) console.error('push subtasks error:', subsErr);
      }
    }
  
    // 共有データの読み込み（サーバ空→seed→再取得）
    async loadSharedData(shareId, tab) {
      if (!this.supabase) return;
      try {
        const { data: tasks, error: tasksError } = await this.supabase
          .from('shared_tasks').select('*').eq('share_id', shareId).eq('tab', tab);
        if (tasksError) throw tasksError;
  
        const { data: subs, error: subsError } = await this.supabase
          .from('shared_subtasks').select('*').eq('share_id', shareId);
        if (subsError) throw subsError;
  
        const localTabTasks = this.tasks.filter(t => t.tab === tab);
  
        if ((tasks?.length ?? 0) === 0 && localTabTasks.length > 0) {
          // ★ サーバが空でローカルにある → まずseed
          await this.pushCurrentTabToSupabase();
  
          // 再取得
          const { data: tasks2 } = await this.supabase
            .from('shared_tasks').select('*').eq('share_id', shareId).eq('tab', tab);
          const { data: subs2 } = await this.supabase
            .from('shared_subtasks').select('*').eq('share_id', shareId);
  
          const sharedTasks2 = this.mapSharedTasksToLocal(tasks2 || [], subs2 || []);
          const other = this.tasks.filter(t => t.tab !== tab);
          this.tasks = [...sharedTasks2, ...other];
        } else {
          // 従来：サーバ優先でマージ
          const sharedTasks = this.mapSharedTasksToLocal(tasks || [], subs || []);
          const other = this.tasks.filter(t => t.tab !== tab);
          this.tasks = [...sharedTasks, ...other];
        }
  
        this.save(); this.render(); this.updateTopTask(); this.updateSharePills();
        this.subscribeToRealtime(shareId, tab);
      } catch (e) {
        console.error('共有データ読み込みエラー:', e);
        alert('共有データの読み込みに失敗しました');
      }
    }
  
    mapSharedTasksToLocal(sharedTasks, sharedSubtasks) {
      return sharedTasks.map(task => ({
        id: task.id,
        title: task.title,
        tab: task.tab,
        priority: task.priority,
        due: task.due_date ? new Date(task.due_date).getTime() : null,
        subtasks: (sharedSubtasks || []).filter(sub => sub.task_id === task.id).map(sub => ({
          id: sub.id, title: sub.title, done: sub.done
        })),
        done: task.done,
        createdAt: new Date(task.created_at).getTime(),
        updatedAt: new Date(task.updated_at).getTime()
      }));
    }
  
    // ===== Realtime =====
    subscribeToRealtime(shareId, tab) {
      if (!this.supabase) return;
      this.realtimeChannel = this.supabase
        .channel(`shared_tasks_${shareId}_${tab}`)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'shared_tasks', filter: `share_id=eq.${shareId}` },
          (p) => this.handleRealtimeChange(p, 'task'))
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'shared_subtasks', filter: `share_id=eq.${shareId}` },
          (p) => this.handleRealtimeChange(p, 'subtask'))
        .subscribe();
    }
    handleRealtimeChange(payload, type) {
      if (type === 'task') this.handleTaskChange(payload);
      else this.handleSubtaskChange(payload);
    }
    handleTaskChange({ eventType, new: n, old: o }) {
      if (eventType === 'INSERT') {
        const t = this.mapSharedTaskToLocal(n); this.tasks.push(t);
      } else if (eventType === 'UPDATE') {
        const i = this.tasks.findIndex(t => t.id === n.id);
        if (i !== -1) this.tasks[i] = this.mapSharedTaskToLocal(n);
      } else if (eventType === 'DELETE') {
        this.tasks = this.tasks.filter(t => t.id !== o.id);
      }
      this.save(); this.render(); this.updateTopTask();
    }
    handleSubtaskChange({ eventType, new: n, old: o }) {
      if (eventType === 'INSERT') {
        const t = this.tasks.find(tt => tt.id === n.task_id);
        if (t) t.subtasks.push({ id: n.id, title: n.title, done: n.done });
      } else if (eventType === 'UPDATE') {
        const t = this.tasks.find(tt => tt.id === n.task_id);
        if (t) {
          const idx = t.subtasks.findIndex(s => s.id === n.id);
          if (idx !== -1) t.subtasks[idx] = { id: n.id, title: n.title, done: n.done };
        }
      } else if (eventType === 'DELETE') {
        const t = this.tasks.find(tt => tt.id === o.task_id);
        if (t) t.subtasks = t.subtasks.filter(s => s.id !== o.id);
      }
      this.save(); this.render(); this.updateTopTask();
    }
    mapSharedTaskToLocal(st) {
      return {
        id: st.id, title: st.title, tab: st.tab, priority: st.priority,
        due: st.due_date ? new Date(st.due_date).getTime() : null,
        subtasks: [], done: st.done,
        createdAt: new Date(st.created_at).getTime(),
        updatedAt: new Date(st.updated_at).getTime()
      };
    }
  
    // ===== 共有表示ピル =====
    updateSharePills() {
      Object.keys(this.shareIds).forEach(tab => {
        const pill = document.getElementById(`${tab}SharePill`);
        if (pill) pill.style.display = this.shareIds[tab] ? 'inline' : 'none';
      });
    }
    saveShareIds() { localStorage.setItem('svt_share_ids', JSON.stringify(this.shareIds)); }
    loadShareIds() { const d = localStorage.getItem('svt_share_ids'); if (d) this.shareIds = JSON.parse(d); }
  
    // ===== Supabase 同期 =====
    async syncTaskToSupabase(task) {
      if (!this.supabase || !this.shareIds[task.tab]) return;
      try {
        const shareId = this.shareIds[task.tab];
        const { error: taskError } = await this.supabase.from('shared_tasks').insert({
          id: task.id, share_id: shareId, tab: task.tab, title: task.title,
          priority: task.priority, due_date: task.due ? new Date(task.due).toISOString() : null,
          done: task.done, created_at: new Date(task.createdAt).toISOString(),
          updated_at: new Date(task.updatedAt).toISOString()
        });
        if (taskError) throw taskError;
  
        if (task.subtasks?.length) {
          const rows = task.subtasks.map(s => ({
            id: s.id, share_id: shareId, task_id: task.id, title: s.title, done: s.done
          }));
          const { error: subtasksError } = await this.supabase.from('shared_subtasks').insert(rows);
          if (subtasksError) throw subtasksError;
        }
      } catch (e) { console.error('Supabase同期エラー:', e); }
    }
  
    async syncTaskUpdateToSupabase(task) {
      if (!this.supabase || !this.shareIds[task.tab]) return;
      try {
        const shareId = this.shareIds[task.tab];
        const { error } = await this.supabase.from('shared_tasks').update({
          title: task.title, priority: task.priority,
          due_date: task.due ? new Date(task.due).toISOString() : null,
          done: task.done, updated_at: new Date(task.updatedAt).toISOString()
        }).eq('id', task.id).eq('share_id', shareId);
        if (error) throw error;
      } catch (e) { console.error('Supabase更新エラー:', e); }
    }
  
    async syncSubtaskUpdateToSupabase(taskId, subtask) {
      if (!this.supabase || !this.shareIds[this.currentTab]) return;
      try {
        const shareId = this.shareIds[this.currentTab];
        const { error } = await this.supabase.from('shared_subtasks').update({
          title: subtask.title, done: subtask.done
        }).eq('id', subtask.id).eq('share_id', shareId);
        if (error) throw error;
      } catch (e) { console.error('Supabaseサブタスク更新エラー:', e); }
    }
  
    async syncSubtasksToSupabase(taskId, subtasks) {
      if (!this.supabase || !this.shareIds[this.currentTab]) return;
      try {
        const shareId = this.shareIds[this.currentTab];
        const rows = subtasks.map(s => ({ id: s.id, share_id: shareId, task_id: taskId, title: s.title, done: s.done }));
        const { error } = await this.supabase.from('shared_subtasks').insert(rows);
        if (error) throw error;
      } catch (e) { console.error('Supabaseサブタスク同期エラー:', e); }
    }
  
    // ===== Utils =====
    generateId() { return Date.now().toString(36) + Math.random().toString(36).substr(2); }
    escapeHtml(text) { const d = document.createElement('div'); d.textContent = text; return d.innerHTML; }
    formatDueDate(ts) {
      const now = new Date(); const due = new Date(ts);
      const diff = Math.ceil((due - now) / (1000*60*60*24));
      if (diff < 0) return '期限切れ';
      if (diff === 0) return '今日';
      if (diff === 1) return '明日';
      if (diff <= 7) return `${diff}日後`;
      return due.toLocaleDateString('ja-JP', { month: 'short', day: 'numeric' });
    }
    isOverdue(ts) { return ts && new Date(ts) < new Date(); }
  }
  
  // 初期化
  const app = new SmartVibeTodo();
  