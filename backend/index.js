require('dotenv').config();
const mongoose = require('mongoose');
const { getJwtSecret } = require('./config');

// Fail fast: refuse to start without a JWT secret rather than booting a server
// that cannot issue or verify tokens.
try {
  getJwtSecret();
} catch (err) {
  console.error(`FATAL: ${err.message}. Set it in the environment or in backend/.env and restart.`);
  process.exit(1);
}

const app = require('./app');

const PORT = process.env.PORT || 5000;

// Database Connection
const connectWithRetry = () => {
  console.log('Attempting to connect to MongoDB...');
  mongoose.connect(process.env.MONGO_URI)
    .then(() => {
      console.log('MongoDB connected');
      app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Database connection error:', err.message);
      console.log('Retrying in 5 seconds...');
      setTimeout(connectWithRetry, 5000);
    });
};

connectWithRetry();
