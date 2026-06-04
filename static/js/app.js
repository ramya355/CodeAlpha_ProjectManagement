/* ── STATE ── */
const API = '/api';
let token = localStorage.getItem('tf_token');
let user  = JSON.parse(localStorage.getItem('tf_user') || 'null');
let ws = null;
let currentProject = null;
let currentTasks = [];

/* ── INIT ── */
document.addEventListener('DOMContentLoaded', () => {
  if (token && user) {
    showApp();
    connectWS();
    navigate('dashboard');
  } else {
    renderAuth();
  }
});

/* ── WEBSOCKET ── */
function connectWS() {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${protocol}://${location.host}`);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = (e) => handleWSMessage(JSON.parse(e.data));
  ws.onclose = () => setTimeout(connectWS, 3000);
}

function handleWSMessage(data) {
  if (data.type === 'task_created') {
    currentTasks.push(data.task);
    renderBoard();
    showToast(`New task: ${data.task.title}`, 'success');
  } else if (data.type === 'task_updated') {
    const idx = currentTasks.findIndex(t => t.id === data.task.id);
    if (idx !== -1) currentTasks[idx] = data.task;
    renderBoard();
  } else if (data.type === 'task_deleted') {
    currentTasks = currentTasks.filter(t => t.id !== data.task_id);
    renderBoard();
  } else if (data.type === 'comment_added') {
    showToast('New comment added');
    const commentsList = document.getElementById('commentsList');
    if (commentsList) appendComment(data.comment);
  } else if (data.type === 'notification') {
    showToast(`🔔 ${data.message}`);
    loadNotifications();
  } else if (data.type === 'member_added') {
    showToast('New member added to project');
  }
}

/* ── NAVIGATION ── */
function navigate(page, data = null) {
  const main = document.getElementById('main');
  if (page === 'dashboard') renderDashboard(main);
  else if (page === 'board') renderBoardPage(main, data);
}

/* ── AUTH ── */
function renderAuth(tab = 'login') {
  document.getElementById('header').style.display = 'none';
  document.getElementById('main').innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-logo">⚡ TaskFlow</div>
        <p class="auth-sub">Collaborative project management for teams</p>
        <div class="tab-switcher">
          <button class="tab ${tab==='login'?'active':''}" onclick="renderAuth('login')">Sign In</button>
          <button class="tab ${tab==='register'?'active':''}" onclick="renderAuth('register')">Register</button>
        </div>
        ${tab === 'login' ? `
          <div class="form-group">
            <label class="form-label">Email</label>
            <input class="form-input" id="loginEmail" type="email" placeholder="you@example.com">
          </div>
          <div class="form-group">
            <label class="form-label">Password</label>
            <input class="form-input" id="loginPwd" type="password" placeholder="••••••••" onkeydown="if(event.key==='Enter')submitLogin()">
          </div>
          <div class="form-error" id="authErr"></div>
          <button class="btn btn-primary btn-full" style="margin-top:16px" onclick="submitLogin()">Sign In →</button>
        ` : `
          <div class="form-group">
            <label class="form-label">Full Name</label>
            <input class="form-input" id="regName" placeholder="Jane Smith">
          </div>
          <div class="form-group">
            <label class="form-label">Email</label>
            <input class="form-input" id="regEmail" type="email" placeholder="you@example.com">
          </div>
          <div class="form-group">
            <label class="form-label">Password</label>
            <input class="form-input" id="regPwd" type="password" placeholder="Min. 6 characters" onkeydown="if(event.key==='Enter')submitRegister()">
          </div>
          <div class="form-error" id="authErr"></div>
          <button class="btn btn-primary btn-full" style="margin-top:16px" onclick="submitRegister()">Create Account →</button>
        `}
      </div>
    </div>
  `;
}

async function submitLogin() {
  const email = document.getElementById('loginEmail')?.value.trim();
  const password = document.getElementById('loginPwd')?.value;
  const err = document.getElementById('authErr');
  if (!email || !password) { err.textContent = 'Fill in all fields'; return; }
  try {
    const data = await apiFetch('/login', 'POST', { email, password });
    onAuthSuccess(data);
  } catch(e) { err.textContent = e.message || 'Invalid credentials'; }
}

async function submitRegister() {
  const name = document.getElementById('regName')?.value.trim();
  const email = document.getElementById('regEmail')?.value.trim();
  const password = document.getElementById('regPwd')?.value;
  const err = document.getElementById('authErr');
  if (!name || !email || !password) { err.textContent = 'Fill in all fields'; return; }
  if (password.length < 6) { err.textContent = 'Password must be 6+ characters'; return; }
  try {
    const data = await apiFetch('/register', 'POST', { name, email, password });
    onAuthSuccess(data);
  } catch(e) { err.textContent = e.message || 'Registration failed'; }
}

function onAuthSuccess(data) {
  token = data.token; user = data.user;
  localStorage.setItem('tf_token', token);
  localStorage.setItem('tf_user', JSON.stringify(user));
  showApp();
  connectWS();
  navigate('dashboard');
  showToast(`Welcome, ${user.name.split(' ')[0]}! 👋`, 'success');
}

function showApp() {
  document.getElementById('header').style.display = 'block';
  const initials = user.name.split(' ').map(n=>n[0]).join('').slice(0,2).toUpperCase();
  document.getElementById('userChip').innerHTML = `
    <div class="user-avatar">${initials}</div>
    <span class="user-name">${user.name.split(' ')[0]}</span>
  `;
  document.getElementById('headerNav').innerHTML = `
    <button class="nav-btn" onclick="navigate('dashboard')">🏠 Projects</button>
  `;
  loadNotifications();
}

function logout() {
  token = null; user = null;
  localStorage.removeItem('tf_token');
  localStorage.removeItem('tf_user');
  if (ws) ws.close();
  renderAuth();
}

/* ── DASHBOARD ── */
async function renderDashboard(main) {
  currentProject = null;
  main.innerHTML = `<div class="loading"><div class="spinner"></div> Loading projects…</div>`;
  const projects = await apiFetch('/projects');
  main.innerHTML = `
    <div class="dashboard">
      <div class="page-header">
        <div>
          <div class="page-title">My Projects</div>
          <div class="page-sub"><span class="realtime-dot"></span>Real-time updates active</div>
        </div>
        <button class="btn btn-primary" onclick="openNewProjectModal()">+ New Project</button>
      </div>
      <div class="project-grid" id="projectGrid">
        ${projects.map(p => projectCard(p)).join('')}
        <div class="project-card new-project-card" onclick="openNewProjectModal()">
          <div class="new-project-icon">+</div>
          <div style="font-size:0.875rem;font-weight:600">New Project</div>
        </div>
      </div>
    </div>
  `;
}

function projectCard(p) {
  return `
    <div class="project-card" style="--card-color:${p.color}" onclick="navigate('board', ${p.id})">
      <div class="project-card-name">${p.name}</div>
      <div class="project-card-desc">${p.description || 'No description'}</div>
      <div class="project-card-meta">
        <span>👥 ${p.member_count} member${p.member_count!==1?'s':''}</span>
        <span>📋 ${p.task_count} task${p.task_count!==1?'s':''}</span>
        <span>📅 ${timeAgo(p.created_at)}</span>
      </div>
    </div>
  `;
}

/* ── NEW PROJECT MODAL ── */
const COLORS = ['#7c6af7','#f87171','#4ade80','#fbbf24','#60a5fa','#fb923c','#e879f9','#2dd4bf'];
let selectedColor = COLORS[0];

function openNewProjectModal() {
  selectedColor = COLORS[0];
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Create New Project</div>
      <button class="modal-close" onclick="closeModal()">✕</button>
    </div>
    <div class="form-group">
      <label class="form-label">Project Name</label>
      <input class="form-input" id="projName" placeholder="e.g. Website Redesign">
    </div>
    <div class="form-group">
      <label class="form-label">Description</label>
      <textarea class="form-textarea" id="projDesc" placeholder="What is this project about?"></textarea>
    </div>
    <div class="form-group">
      <label class="form-label">Color</label>
      <div class="color-picker">
        ${COLORS.map(c => `<div class="color-dot ${c===selectedColor?'selected':''}" style="background:${c}" onclick="selectColor('${c}', this)"></div>`).join('')}
      </div>
    </div>
    <div class="form-error" id="projErr"></div>
    <div style="display:flex;gap:10px;margin-top:20px">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="createProject()">Create Project</button>
    </div>
  `);
}

function selectColor(color, el) {
  selectedColor = color;
  document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('selected'));
  el.classList.add('selected');
}

async function createProject() {
  const name = document.getElementById('projName')?.value.trim();
  const description = document.getElementById('projDesc')?.value.trim();
  const err = document.getElementById('projErr');
  if (!name) { err.textContent = 'Project name is required'; return; }
  try {
    await apiFetch('/projects', 'POST', { name, description, color: selectedColor });
    closeModal();
    showToast('Project created! 🎉', 'success');
    navigate('dashboard');
  } catch(e) { err.textContent = e.message; }
}

/* ── BOARD ── */
async function renderBoardPage(main, projectId) {
  main.innerHTML = `<div class="loading"><div class="spinner"></div> Loading board…</div>`;
  const [project, tasks] = await Promise.all([
    apiFetch(`/projects/${projectId}`),
    apiFetch(`/projects/${projectId}/tasks`)
  ]);
  currentProject = project;
  currentTasks = tasks;

  main.innerHTML = `
    <div class="board-page">
      <div class="board-header">
        <button class="back-btn" onclick="navigate('dashboard')">← Projects</button>
        <div style="width:10px;height:10px;border-radius:50%;background:${project.color}"></div>
        <div class="board-title">${project.name}</div>
        <div class="board-actions">
          <button class="btn btn-outline btn-sm" onclick="openMembersModal()">👥 Members (${project.members.length})</button>
          <button class="btn btn-primary btn-sm" onclick="openNewTaskModal('todo')">+ Add Task</button>
        </div>
      </div>
      <div class="board-columns" id="boardColumns"></div>
    </div>
  `;
  renderBoard();
}

function renderBoard() {
  const container = document.getElementById('boardColumns');
  if (!container) return;

  const columns = [
    { id: 'todo', label: '📋 To Do', color: 'var(--text2)' },
    { id: 'inprogress', label: '🔄 In Progress', color: 'var(--yellow)' },
    { id: 'done', label: '✅ Done', color: 'var(--green)' }
  ];

  container.innerHTML = columns.map(col => {
    const tasks = currentTasks.filter(t => t.status === col.id);
    return `
      <div class="column">
        <div class="column-header">
          <div class="column-title" style="color:${col.color}">
            ${col.label}
            <span class="column-count">${tasks.length}</span>
          </div>
          <button class="column-add" onclick="openNewTaskModal('${col.id}')">+</button>
        </div>
        <div class="column-body">
          ${tasks.length ? tasks.map(t => taskCard(t)).join('') : `<div class="empty-state" style="padding:24px"><div class="empty-icon" style="font-size:1.5rem">📭</div><div class="empty-text">No tasks yet</div></div>`}
        </div>
      </div>
    `;
  }).join('');
}

function taskCard(t) {
  const isOverdue = t.due_date && new Date(t.due_date) < new Date() && t.status !== 'done';
  return `
    <div class="task-card" onclick="openTaskDetail(${t.id})">
      <div class="task-title">${t.title}</div>
      ${t.description ? `<div class="task-desc">${t.description}</div>` : ''}
      <div class="task-meta">
        <span class="priority-badge priority-${t.priority}">${t.priority}</span>
        ${t.due_date ? `<span class="task-due ${isOverdue?'overdue':''}">📅 ${t.due_date}</span>` : ''}
        ${t.comment_count > 0 ? `<span class="comment-count">💬 ${t.comment_count}</span>` : ''}
        ${t.assigned_name ? `<span class="task-assignee">👤 ${t.assigned_name.split(' ')[0]}</span>` : ''}
      </div>
    </div>
  `;
}

/* ── NEW TASK MODAL ── */
async function openNewTaskModal(defaultStatus = 'todo') {
  const members = currentProject?.members || [];
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Create Task</div>
      <button class="modal-close" onclick="closeModal()">✕</button>
    </div>
    <div class="form-group">
      <label class="form-label">Title *</label>
      <input class="form-input" id="taskTitle" placeholder="Task title">
    </div>
    <div class="form-group">
      <label class="form-label">Description</label>
      <textarea class="form-textarea" id="taskDesc" placeholder="Task details..."></textarea>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="form-group">
        <label class="form-label">Status</label>
        <select class="form-select" id="taskStatus">
          <option value="todo" ${defaultStatus==='todo'?'selected':''}>To Do</option>
          <option value="inprogress" ${defaultStatus==='inprogress'?'selected':''}>In Progress</option>
          <option value="done" ${defaultStatus==='done'?'selected':''}>Done</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Priority</label>
        <select class="form-select" id="taskPriority">
          <option value="low">Low</option>
          <option value="medium" selected>Medium</option>
          <option value="high">High</option>
        </select>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="form-group">
        <label class="form-label">Assign To</label>
        <select class="form-select" id="taskAssign">
          <option value="">Unassigned</option>
          ${members.map(m => `<option value="${m.id}">${m.name}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Due Date</label>
        <input class="form-input" id="taskDue" type="date">
      </div>
    </div>
    <div class="form-error" id="taskErr"></div>
    <div style="display:flex;gap:10px;margin-top:20px">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="createTask()">Create Task</button>
    </div>
  `);
}

async function createTask() {
  const title = document.getElementById('taskTitle')?.value.trim();
  const err = document.getElementById('taskErr');
  if (!title) { err.textContent = 'Title is required'; return; }
  try {
    await apiFetch(`/projects/${currentProject.id}/tasks`, 'POST', {
      title,
      description: document.getElementById('taskDesc')?.value,
      status: document.getElementById('taskStatus')?.value,
      priority: document.getElementById('taskPriority')?.value,
      assigned_to: document.getElementById('taskAssign')?.value || null,
      due_date: document.getElementById('taskDue')?.value || null
    });
    closeModal();
    showToast('Task created!', 'success');
  } catch(e) { err.textContent = e.message; }
}

/* ── TASK DETAIL ── */
async function openTaskDetail(taskId) {
  const task = currentTasks.find(t => t.id === taskId);
  if (!task) return;
  const comments = await apiFetch(`/tasks/${taskId}/comments`);
  const members = currentProject?.members || [];

  openModal(`
    <div class="modal-header">
      <div class="modal-title">Task Detail</div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-danger btn-sm" onclick="deleteTask(${taskId})">🗑 Delete</button>
        <button class="modal-close" onclick="closeModal()">✕</button>
      </div>
    </div>
    <div class="task-detail">
      <div class="task-detail-main">
        <div class="form-group">
          <label class="form-label">Title</label>
          <input class="form-input" id="editTitle" value="${task.title}">
        </div>
        <div class="form-group">
          <label class="form-label">Description</label>
          <textarea class="form-textarea" id="editDesc">${task.description || ''}</textarea>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label class="form-label">Status</label>
            <select class="form-select" id="editStatus">
              <option value="todo" ${task.status==='todo'?'selected':''}>📋 To Do</option>
              <option value="inprogress" ${task.status==='inprogress'?'selected':''}>🔄 In Progress</option>
              <option value="done" ${task.status==='done'?'selected':''}>✅ Done</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Priority</label>
            <select class="form-select" id="editPriority">
              <option value="low" ${task.priority==='low'?'selected':''}>Low</option>
              <option value="medium" ${task.priority==='medium'?'selected':''}>Medium</option>
              <option value="high" ${task.priority==='high'?'selected':''}>High</option>
            </select>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label class="form-label">Assign To</label>
            <select class="form-select" id="editAssign">
              <option value="">Unassigned</option>
              ${members.map(m => `<option value="${m.id}" ${task.assigned_to==m.id?'selected':''}>${m.name}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Due Date</label>
            <input class="form-input" id="editDue" type="date" value="${task.due_date || ''}">
          </div>
        </div>
        <button class="btn btn-primary" onclick="updateTask(${taskId})">💾 Save Changes</button>

        <div style="margin-top:24px">
          <div class="form-label" style="margin-bottom:12px">💬 Comments (${comments.length})</div>
          <div class="comments-list" id="commentsList">
            ${comments.map(c => commentHTML(c)).join('')}
          </div>
          <div class="comment-input-row">
            <input id="commentInput" placeholder="Add a comment..." onkeydown="if(event.key==='Enter')addComment(${taskId})">
            <button class="btn btn-primary btn-sm" onclick="addComment(${taskId})">Send</button>
          </div>
        </div>
      </div>
      <div class="task-detail-sidebar">
        <div class="form-label" style="margin-bottom:12px">👥 Team Members</div>
        ${members.map(m => `
          <div class="member-item">
            <div class="member-avatar">${m.name.split(' ').map(n=>n[0]).join('').slice(0,2)}</div>
            <div>
              <div style="font-size:0.825rem;font-weight:500">${m.name}</div>
              <div class="member-role">${m.role}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `);
}

function commentHTML(c) {
  return `
    <div class="comment-item">
      <div class="comment-avatar">${c.user_name?.split(' ').map(n=>n[0]).join('').slice(0,2) || '?'}</div>
      <div class="comment-body">
        <div class="comment-author">${c.user_name}</div>
        <div class="comment-text">${c.content}</div>
        <div class="comment-time">${timeAgo(c.created_at)}</div>
      </div>
    </div>
  `;
}

function appendComment(comment) {
  const list = document.getElementById('commentsList');
  if (list) list.insertAdjacentHTML('beforeend', commentHTML(comment));
}

async function addComment(taskId) {
  const input = document.getElementById('commentInput');
  const content = input?.value.trim();
  if (!content) return;
  input.value = '';
  try {
    const comment = await apiFetch(`/tasks/${taskId}/comments`, 'POST', { content });
    appendComment(comment);
  } catch(e) { showToast('Failed to add comment', 'error'); }
}

async function updateTask(taskId) {
  try {
    await apiFetch(`/tasks/${taskId}`, 'PUT', {
      title: document.getElementById('editTitle')?.value,
      description: document.getElementById('editDesc')?.value,
      status: document.getElementById('editStatus')?.value,
      priority: document.getElementById('editPriority')?.value,
      assigned_to: document.getElementById('editAssign')?.value || null,
      due_date: document.getElementById('editDue')?.value || null
    });
    closeModal();
    showToast('Task updated!', 'success');
  } catch(e) { showToast('Update failed', 'error'); }
}

async function deleteTask(taskId) {
  if (!confirm('Delete this task?')) return;
  await apiFetch(`/tasks/${taskId}`, 'DELETE');
  closeModal();
  showToast('Task deleted');
}

/* ── MEMBERS MODAL ── */
async function openMembersModal() {
  const allUsers = await apiFetch('/users');
  const memberIds = currentProject.members.map(m => m.id);
  openModal(`
    <div class="modal-header">
      <div class="modal-title">👥 Project Members</div>
      <button class="modal-close" onclick="closeModal()">✕</button>
    </div>
    <div style="margin-bottom:20px">
      ${currentProject.members.map(m => `
        <div class="member-item" style="padding:10px 0;border-bottom:1px solid var(--border)">
          <div class="member-avatar">${m.name.split(' ').map(n=>n[0]).join('').slice(0,2)}</div>
          <div>
            <div style="font-weight:600">${m.name}</div>
            <div style="font-size:0.75rem;color:var(--text3)">${m.email} · ${m.role}</div>
          </div>
        </div>
      `).join('')}
    </div>
    ${allUsers.filter(u => !memberIds.includes(u.id)).length > 0 ? `
      <div class="form-label">Add Member</div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <select class="form-select" id="addMemberSelect">
          ${allUsers.filter(u => !memberIds.includes(u.id)).map(u => `<option value="${u.id}">${u.name} (${u.email})</option>`).join('')}
        </select>
        <button class="btn btn-primary" onclick="addMember()">Add</button>
      </div>
    ` : '<div style="color:var(--text3);font-size:0.875rem">No more users to add</div>'}
  `);
}

async function addMember() {
  const userId = document.getElementById('addMemberSelect')?.value;
  if (!userId) return;
  await apiFetch(`/projects/${currentProject.id}/members`, 'POST', { user_id: parseInt(userId) });
  const project = await apiFetch(`/projects/${currentProject.id}`);
  currentProject = project;
  closeModal();
  showToast('Member added!', 'success');
}

/* ── NOTIFICATIONS ── */
async function loadNotifications() {
  try {
    const notifs = await apiFetch('/notifications');
    const unread = notifs.filter(n => !n.read).length;
    const badge = document.getElementById('notifBadge');
    if (badge) {
      badge.textContent = unread;
      badge.style.display = unread > 0 ? 'flex' : 'none';
    }
    const list = document.getElementById('notifList');
    if (list) {
      list.innerHTML = notifs.length ? notifs.map(n => `
        <div class="notif-item ${n.read?'':'unread'}">
          <div>${n.message}</div>
          <div class="notif-time">${timeAgo(n.created_at)}</div>
        </div>
      `).join('') : '<div class="notif-item">No notifications</div>';
    }
  } catch {}
}

function toggleNotifications() {
  const panel = document.getElementById('notifPanel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') loadNotifications();
}

async function markAllRead() {
  await apiFetch('/notifications/read', 'PUT');
  loadNotifications();
}

/* ── MODAL ── */
function openModal(html) {
  const modal = document.getElementById('modal');
  const overlay = document.getElementById('modalOverlay');
  modal.innerHTML = html;
  overlay.classList.add('active');
  modal.classList.add('active');
}

function closeModal() {
  document.getElementById('modal').classList.remove('active');
  document.getElementById('modalOverlay').classList.remove('active');
}

/* ── UTILITIES ── */
async function apiFetch(path, method = 'GET', body = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (token) opts.headers['Authorization'] = `Bearer ${token}`;
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(API + path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

let toastTimeout;
function showToast(message, type = '') {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className = `toast show ${type}`;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('show'), 3000);
}

function timeAgo(dateStr) {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs/24)}d ago`;
}
