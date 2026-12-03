const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Wish = require('../models/Wish');
const auth = require('../middleware/auth');

// Shapes a wish for the public listing. Fields are allow-listed so anything
// added to the schema later stays private until it is exposed here on purpose.
// contactInfo and the grantor's identity are only included for the two parties
// to the wish: its owner and the user who granted it.
function toListItem(wish, viewerId) {
  const item = {
    _id: wish._id,
    title: wish.title,
    description: wish.description,
    priceRange: wish.priceRange,
    imageUrl: wish.imageUrl,
    user: wish.user ? { _id: wish.user._id, name: wish.user.name } : null,
    granted: wish.granted,
    expectedDate: wish.expectedDate,
    createdAt: wish.createdAt,
  };

  const isOwner = Boolean(viewerId && wish.user && wish.user._id.toString() === viewerId);
  const isGrantor = Boolean(viewerId && wish.grantor && wish.grantor._id.toString() === viewerId);

  if (isOwner || isGrantor) {
    item.contactInfo = wish.contactInfo;
    item.grantor = wish.grantor ? { _id: wish.grantor._id, name: wish.grantor.name } : null;
  }

  return item;
}

// Get all wishes (public; a valid token unlocks the viewer's own private details)
router.get('/', auth.optional, async (req, res) => {
  try {
    const viewerId = req.user?.id ? String(req.user.id) : null;
    const wishes = await Wish.find()
      .populate('user', 'name')
      .populate('grantor', 'name')
      .lean();
    res.json(wishes.map((wish) => toListItem(wish, viewerId)));
  } catch (err) {
    console.error('Fetch all wishes error:', err.message);
    res.status(500).json({ message: 'Error fetching wishes' });
  }
});

// Create a wish
router.post('/', auth, async (req, res) => {
  const { title, description, priceRange, imageUrl, expectedDate, contactInfo } = req.body;
  try {
    const wish = new Wish({ 
      title, 
      description, 
      priceRange, 
      imageUrl, 
      user: req.user.id, 
      expectedDate, 
      contactInfo 
    });
    await wish.save();
    res.status(201).json(wish);
  } catch (err) {
    console.error('Create wish error:', err.message);
    res.status(400).json({ message: 'Error creating wish' });
  }
});

// Get context-user's wishes
router.get('/me', auth, async (req, res) => {
  try {
    const wishes = await Wish.find({ user: req.user.id });
    res.json(wishes);
  } catch (err) {
    console.error('Fetch my wishes error:', err.message);
    res.status(500).json({ message: 'Error fetching your wishes' });
  }
});

// Grant a wish
router.patch('/:id/grant', auth, async (req, res) => {
  try {
    const wishId = req.params.id;
    const userId = req.user.id;

    // Reject malformed IDs up front; otherwise mongoose throws a CastError (500)
    if (!mongoose.isObjectIdOrHexString(wishId)) {
      return res.status(400).json({ message: 'Invalid wish ID' });
    }

    console.log(`Attempting to grant wish: ${wishId} by user: ${userId}`);

    // Atomic update: only update if not granted and not owned by the user
    const wish = await Wish.findOneAndUpdate(
      { 
        _id: wishId, 
        granted: false, 
        user: { $ne: userId } 
      },
      { 
        $set: { granted: true, grantor: userId } 
      },
      { new: true }
    );

    if (!wish) {
      // Check why it failed for better logging (but return generic error)
      const existing = await Wish.findById(wishId);
      if (!existing) return res.status(404).json({ message: 'Wish not found' });
      if (existing.user.toString() === userId) return res.status(400).json({ message: 'You cannot grant your own wish!' });
      if (existing.granted) return res.status(400).json({ message: 'Wish already granted' });
      
      return res.status(400).json({ message: 'Unable to grant wish' });
    }

    console.log('Wish granted successfully');
    res.json(wish);
  } catch (err) {
    console.error('Grant wish error:', err.message);
    res.status(500).json({ message: 'An internal server error occurred' });
  }
});

module.exports = router;
