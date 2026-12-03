const express = require('express');
const cors = require('cors');
const path = require('path');

// Builds the Express application without connecting to MongoDB or
// listening on a port, so it can be imported directly by tests.
const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Serve Static Frontend Files
app.use(express.static(path.join(__dirname, '../frontend')));

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/wishes', require('./routes/wishes'));

// Catch-all route for frontend (for SPA-like behavior)
app.get(/.*/, (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

module.exports = app;
