const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const { WebSocketServer } = require('ws');
const http = require('http');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const JWT_SECRET = 'taskflow_secret_2024';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'static')));

// ── DATABASE ──────────────────────────────────────────────────────────────────
const db = new sqlite3.Database('./taskflow.db');

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    avatar TEXT DEFAULT '👤',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    color TEXT DEFAULT '#e8c97a',
    owner_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (owner_id) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS project_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT DEFAULT 'member',
    FOREIGN KEY (project_id) REFERENCES projects(id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    UNIQUE(project_id, user_id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT DEFAULT 'todo',
    priority TEXT DEFAULT 'medium',
    assigned_to INTEGER,
    due_date TEXT,
    created_by INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    FOREIGN KEY (assigned_to) REFERENCES users(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    message TEXT NOT NULL,
    type TEXT DEFAULT 'info',
    read INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);
});

// ── WEBSOCKET ─────────────────────────────────────────────────────────────────
const clients = new Map(); // userId -> ws

wss.on('connection', (ws, req) => {
  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg);
      if (data.type === 'auth') {
        const decoded = jwt.verify(data.token, JWT_SECRET);
        clients.set(decoded.id, ws);
        ws.userId = decoded.id;
      }
    } catch {}
  });
  ws.on('close', () => {
    if (ws.userId) clients.delete(ws.userId);
  });
});

function broadcast(userIds, event) {
  userIds.forEach(uid => {
    const client = clients.get(uid);
    if (client && client.readyState === 1) {
      client.send(JSON.stringify(event));
    }
  });
}

function getProjectMemberIds(projectId, cb) {
  db.all('SELECT user_id FROM project_members WHERE project_id = ?', [projectId], (err, rows) => {
    cb(rows ? rows.map(r => r.user_id) : []);
  });
}

// ── AUTH MIDDLEWARE ───────────────────────────────────────────────────────────
const auth = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// ── AUTH ROUTES ───────────────────────────────────────────────────────────────
app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password)
    return res.status(400).json({ error: 'All fields required' });
  const hash = bcrypt.hashSync(password, 10);
  db.run('INSERT INTO users (name, email, password) VALUES (?,?,?)', [name, email, hash], function(err) {
    if (err) return res.status(400).json({ error: 'Email already exists' });
    const token = jwt.sign({ id: this.lastID, name, email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: this.lastID, name, email } });
  });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  db.get('SELECT * FROM users WHERE email = ?', [email], (err, user) => {
    if (!user || !bcrypt.compareSync(password, user.password))
      return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user.id, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
  });
});

app.get('/api/users', auth, (req, res) => {
  db.all('SELECT id, name, email, avatar FROM users WHERE id != ?', [req.user.id], (err, rows) => res.json(rows));
});

// ── PROJECT ROUTES ────────────────────────────────────────────────────────────
app.post('/api/projects', auth, (req, res) => {
  const { name, description, color } = req.body;
  if (!name) return res.status(400).json({ error: 'Project name required' });
  db.run('INSERT INTO projects (name, description, color, owner_id) VALUES (?,?,?,?)',
    [name, description, color || '#e8c97a', req.user.id], function(err) {
      const projectId = this.lastID;
      db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?,?,?)',
        [projectId, req.user.id, 'owner'], () => {
          res.json({ id: projectId, name, description, color, owner_id: req.user.id });
        });
    });
});

app.get('/api/projects', auth, (req, res) => {
  db.all(`
    SELECT p.*, u.name as owner_name,
           COUNT(DISTINCT pm.user_id) as member_count,
           COUNT(DISTINCT t.id) as task_count
    FROM projects p
    JOIN project_members pm2 ON p.id = pm2.project_id AND pm2.user_id = ?
    JOIN users u ON p.owner_id = u.id
    LEFT JOIN project_members pm ON p.id = pm.project_id
    LEFT JOIN tasks t ON p.id = t.project_id
    GROUP BY p.id ORDER BY p.created_at DESC
  `, [req.user.id], (err, rows) => res.json(rows || []));
});

app.get('/api/projects/:id', auth, (req, res) => {
  db.get(`SELECT p.*, u.name as owner_name FROM projects p
    JOIN users u ON p.owner_id = u.id WHERE p.id = ?`, [req.params.id], (err, project) => {
    if (!project) return res.status(404).json({ error: 'Project not found' });
    db.all(`SELECT u.id, u.name, u.email, u.avatar, pm.role
      FROM project_members pm JOIN users u ON pm.user_id = u.id
      WHERE pm.project_id = ?`, [req.params.id], (err, members) => {
      res.json({ ...project, members });
    });
  });
});

app.post('/api/projects/:id/members', auth, (req, res) => {
  const { user_id } = req.body;
  db.run('INSERT OR IGNORE INTO project_members (project_id, user_id) VALUES (?,?)',
    [req.params.id, user_id], function(err) {
      db.get('SELECT u.id, u.name, u.email FROM users u WHERE u.id = ?', [user_id], (err, user) => {
        getProjectMemberIds(req.params.id, (ids) => {
          broadcast(ids, { type: 'member_added', project_id: req.params.id, user });
        });
        // Notify the added user
        db.run('INSERT INTO notifications (user_id, message, type) VALUES (?,?,?)',
          [user_id, `You were added to a project`, 'info']);
        res.json({ success: true });
      });
    });
});

// ── TASK ROUTES ───────────────────────────────────────────────────────────────
app.get('/api/projects/:id/tasks', auth, (req, res) => {
  db.all(`
    SELECT t.*, u.name as assigned_name, u.avatar as assigned_avatar,
           cu.name as creator_name,
           COUNT(c.id) as comment_count
    FROM tasks t
    LEFT JOIN users u ON t.assigned_to = u.id
    LEFT JOIN users cu ON t.created_by = cu.id
    LEFT JOIN comments c ON t.id = c.task_id
    WHERE t.project_id = ?
    GROUP BY t.id ORDER BY t.created_at DESC
  `, [req.params.id], (err, rows) => res.json(rows || []));
});

app.post('/api/projects/:id/tasks', auth, (req, res) => {
  const { title, description, status, priority, assigned_to, due_date } = req.body;
  if (!title) return res.status(400).json({ error: 'Title required' });
  db.run(`INSERT INTO tasks (project_id, title, description, status, priority, assigned_to, due_date, created_by)
    VALUES (?,?,?,?,?,?,?,?)`,
    [req.params.id, title, description, status || 'todo', priority || 'medium', assigned_to || null, due_date || null, req.user.id],
    function(err) {
      const taskId = this.lastID;
      db.get(`SELECT t.*, u.name as assigned_name, cu.name as creator_name
        FROM tasks t LEFT JOIN users u ON t.assigned_to = u.id
        LEFT JOIN users cu ON t.created_by = cu.id WHERE t.id = ?`, [taskId], (err, task) => {
        getProjectMemberIds(req.params.id, (ids) => {
          broadcast(ids, { type: 'task_created', task });
        });
        if (assigned_to) {
          db.run('INSERT INTO notifications (user_id, message, type) VALUES (?,?,?)',
            [assigned_to, `You have been assigned a new task: ${title}`, 'task']);
          broadcast([assigned_to], { type: 'notification', message: `New task assigned: ${title}` });
        }
        res.json(task);
      });
    });
});

app.put('/api/tasks/:id', auth, (req, res) => {
  const { title, description, status, priority, assigned_to, due_date } = req.body;
  db.run(`UPDATE tasks SET title=?, description=?, status=?, priority=?, assigned_to=?, due_date=?
    WHERE id = ?`, [title, description, status, priority, assigned_to || null, due_date || null, req.params.id],
    function(err) {
      db.get(`SELECT t.*, u.name as assigned_name, cu.name as creator_name, t.project_id
        FROM tasks t LEFT JOIN users u ON t.assigned_to = u.id
        LEFT JOIN users cu ON t.created_by = cu.id WHERE t.id = ?`, [req.params.id], (err, task) => {
        getProjectMemberIds(task.project_id, (ids) => {
          broadcast(ids, { type: 'task_updated', task });
        });
        res.json(task);
      });
    });
});

app.delete('/api/tasks/:id', auth, (req, res) => {
  db.get('SELECT project_id FROM tasks WHERE id = ?', [req.params.id], (err, task) => {
    db.run('DELETE FROM tasks WHERE id = ?', [req.params.id], () => {
      getProjectMemberIds(task.project_id, (ids) => {
        broadcast(ids, { type: 'task_deleted', task_id: parseInt(req.params.id) });
      });
      res.json({ success: true });
    });
  });
});

// ── COMMENT ROUTES ────────────────────────────────────────────────────────────
app.get('/api/tasks/:id/comments', auth, (req, res) => {
  db.all(`SELECT c.*, u.name as user_name, u.avatar FROM comments c
    JOIN users u ON c.user_id = u.id WHERE c.task_id = ? ORDER BY c.created_at ASC`,
    [req.params.id], (err, rows) => res.json(rows || []));
});

app.post('/api/tasks/:id/comments', auth, (req, res) => {
  const { content } = req.body;
  if (!content) return res.status(400).json({ error: 'Comment cannot be empty' });
  db.run('INSERT INTO comments (task_id, user_id, content) VALUES (?,?,?)',
    [req.params.id, req.user.id, content], function(err) {
      db.get(`SELECT c.*, u.name as user_name, u.avatar FROM comments c
        JOIN users u ON c.user_id = u.id WHERE c.id = ?`, [this.lastID], (err, comment) => {
        db.get('SELECT project_id FROM tasks WHERE id = ?', [req.params.id], (err, task) => {
          getProjectMemberIds(task.project_id, (ids) => {
            broadcast(ids, { type: 'comment_added', task_id: parseInt(req.params.id), comment });
          });
        });
        res.json(comment);
      });
    });
});

// ── NOTIFICATION ROUTES ───────────────────────────────────────────────────────
app.get('/api/notifications', auth, (req, res) => {
  db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
    [req.user.id], (err, rows) => res.json(rows || []));
});

app.put('/api/notifications/read', auth, (req, res) => {
  db.run('UPDATE notifications SET read = 1 WHERE user_id = ?', [req.user.id], () => res.json({ success: true }));
});

// Serve frontend
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'static', 'index.html')));

server.listen(3001, () => console.log('TaskFlow running on http://localhost:3001'));
