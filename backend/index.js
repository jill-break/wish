require('dotenv').config();
const { getJwtSecret } = require('./config/jwt');

// Refuse to start without a signing secret rather than running a server that
// cannot issue or check tokens.
try {
  getJwtSecret();
} catch (err) {
  console.error(`FATAL: ${err.message}. Set JWT_SECRET in the environment or backend/.env.`);
  process.exit(1);
}

const mongoose = require('mongoose');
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
