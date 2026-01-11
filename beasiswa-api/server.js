require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const bodyParser = require('body-parser');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static('public'));

// Database Connection
// Database Connection
const db = mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'Ajo010505',
    database: process.env.DB_NAME || 'beasiswa_api',
    port: parseInt(process.env.DB_PORT) || 3309  // ← TAMBAHKAN INI
});

db.connect((err) => {
    if (err) {
        console.error('Database connection failed:', err);
        return;
    }
    console.log('Connected to MySQL Database');
});

// Generate API Key
function generateApiKey() {
    return crypto.randomBytes(32).toString('hex');
}

// Middleware untuk validasi API Key
function validateApiKey(req, res, next) {
    const apiKey = req.headers['x-api-key'] || req.query.api_key;
    
    if (!apiKey) {
        return res.status(401).json({
            success: false,
            message: 'API Key required. Include it in header "x-api-key" or query parameter "api_key"'
        });
    }

    const query = 'SELECT * FROM users WHERE api_key = ?';
    db.query(query, [apiKey], (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Database error'
            });
        }

        if (results.length === 0) {
            return res.status(403).json({
                success: false,
                message: 'Invalid API Key'
            });
        }

        req.user = results[0];
        next();
    });
}

// ========== ENDPOINTS ==========

// Root endpoint
app.get('/', (req, res) => {
    res.sendFile(__dirname + '/public/index.html');
});

// 1. Registrasi User untuk mendapatkan API Key
app.post('/api/register', (req, res) => {
    const { name, email, organization } = req.body;

    if (!name || !email) {
        return res.status(400).json({
            success: false,
            message: 'Name and email are required'
        });
    }

    // Validasi email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid email format'
        });
    }

    const apiKey = generateApiKey();
    const query = 'INSERT INTO users (name, email, organization, api_key) VALUES (?, ?, ?, ?)';

    db.query(query, [name, email, organization || null, apiKey], (err, result) => {
        if (err) {
            if (err.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({
                    success: false,
                    message: 'Email already registered'
                });
            }
            return res.status(500).json({
                success: false,
                message: 'Registration failed'
            });
        }

        res.status(201).json({
            success: true,
            message: 'Registration successful',
            data: {
                name,
                email,
                organization,
                api_key: apiKey
            }
        });
    });
});

// 2. Get semua beasiswa (dengan filter & search)
app.get('/api/scholarships', validateApiKey, (req, res) => {
    const { jenjang, negara, search, sort_by, order } = req.query;
    
    let query = 'SELECT * FROM scholarships WHERE 1=1';
    const params = [];

    // Filter berdasarkan jenjang
    if (jenjang) {
        query += ' AND jenjang = ?';
        params.push(jenjang);
    }

    // Filter berdasarkan negara
    if (negara) {
        query += ' AND negara LIKE ?';
        params.push(`%${negara}%`);
    }

    // Search di nama beasiswa atau penyelenggara
    if (search) {
        query += ' AND (nama_beasiswa LIKE ? OR penyelenggara LIKE ? OR deskripsi LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    // Sorting
    const validSortColumns = ['deadline', 'nama_beasiswa', 'jenjang', 'negara'];
    const sortColumn = validSortColumns.includes(sort_by) ? sort_by : 'deadline';
    const sortOrder = order === 'desc' ? 'DESC' : 'ASC';
    query += ` ORDER BY ${sortColumn} ${sortOrder}`;

    db.query(query, params, (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Failed to fetch scholarships'
            });
        }

        res.json({
            success: true,
            count: results.length,
            data: results
        });
    });
});

// 3. Get beasiswa by ID
app.get('/api/scholarships/:id', validateApiKey, (req, res) => {
    const { id } = req.params;
    const query = 'SELECT * FROM scholarships WHERE id = ?';

    db.query(query, [id], (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Database error'
            });
        }

        if (results.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Scholarship not found'
            });
        }

        res.json({
            success: true,
            data: results[0]
        });
    });
});

// 4. Get beasiswa yang deadline-nya masih aktif
app.get('/api/scholarships/active/list', validateApiKey, (req, res) => {
    const query = 'SELECT * FROM scholarships WHERE deadline >= CURDATE() ORDER BY deadline ASC';

    db.query(query, (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Failed to fetch active scholarships'
            });
        }

        res.json({
            success: true,
            count: results.length,
            data: results
        });
    });
});

// 5. Statistik beasiswa
app.get('/api/statistics', validateApiKey, (req, res) => {
    const queries = {
        total: 'SELECT COUNT(*) as total FROM scholarships',
        byJenjang: 'SELECT jenjang, COUNT(*) as count FROM scholarships GROUP BY jenjang',
        byNegara: 'SELECT negara, COUNT(*) as count FROM scholarships GROUP BY negara ORDER BY count DESC LIMIT 10',
        active: 'SELECT COUNT(*) as active FROM scholarships WHERE deadline >= CURDATE()'
    };

    let stats = {};
    let completed = 0;

    Object.keys(queries).forEach(key => {
        db.query(queries[key], (err, results) => {
            if (!err) {
                stats[key] = results;
            }
            completed++;
            
            if (completed === Object.keys(queries).length) {
                res.json({
                    success: true,
                    data: stats
                });
            }
        });
    });
});

// 6. Endpoint untuk cek API Key
app.get('/api/validate', validateApiKey, (req, res) => {
    res.json({
        success: true,
        message: 'API Key is valid',
        user: {
            name: req.user.name,
            email: req.user.email,
            organization: req.user.organization
        }
    });
});

// Error handler untuk route tidak ditemukan
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: 'Endpoint not found'
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`Beasiswa API Server running on http://localhost:${PORT}`);
    console.log(`API Documentation: http://localhost:${PORT}/docs.html`);
});