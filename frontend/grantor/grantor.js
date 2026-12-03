import apiService from '../scripts/apiService.js';

const PLACEHOLDER_IMAGE = 'https://via.placeholder.com/400x200?text=MyWish';
const GRANT_LABEL = 'Grant This Wish 🎁';
const GRANTING_LABEL = 'Granting…';

const wishesContainer = document.getElementById("grantor-wishes");

// Only allow http(s) image URLs; anything else falls back to the placeholder
function safeImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return PLACEHOLDER_IMAGE;
  try {
    const parsed = new URL(url, window.location.href);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : PLACEHOLDER_IMAGE;
  } catch {
    return PLACEHOLDER_IMAGE;
  }
}

function showMessage(className, text) {
  const msg = document.createElement('p');
  msg.className = className;
  msg.textContent = text;
  wishesContainer.replaceChildren(msg);
}

function showLoading() {
  const loader = document.createElement('div');
  loader.className = 'loader-container';

  const spinner = document.createElement('div');
  spinner.className = 'spinner';

  const text = document.createElement('p');
  text.textContent = 'Searching for wishes...';

  loader.append(spinner, text);
  wishesContainer.replaceChildren(loader);
}

// Build a wish card with DOM APIs so user-supplied fields are never parsed as HTML
function createWishCard(wish) {
  const wishCard = document.createElement('div');
  wishCard.className = 'wish-card';

  const img = document.createElement('img');
  img.src = safeImageUrl(wish.imageUrl);
  img.alt = wish.title || 'Wish image';
  img.className = 'gift-image';

  const content = document.createElement('div');
  content.className = 'wish-card-content';

  const meta = document.createElement('div');
  meta.className = 'wish-meta';
  meta.textContent = `Wisher: ${wish.user?.name || 'Anonymous'}`;

  const title = document.createElement('h3');
  title.textContent = wish.title;

  const price = document.createElement('p');
  price.className = 'price';
  price.textContent = wish.priceRange;

  const desc = document.createElement('p');
  desc.textContent = wish.description;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'grant-wish-btn';
  btn.dataset.id = wish._id;
  btn.textContent = GRANT_LABEL;

  const error = document.createElement('p');
  error.className = 'error grant-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;

  content.append(meta, title, price, desc, btn, error);
  wishCard.append(img, content);
  return wishCard;
}

async function handleGrant(btn) {
  if (btn.disabled) return; // request already in flight

  const token = localStorage.getItem('token');
  if (!token) {
    alert('Please login to grant a wish!');
    window.location.href = '../login/login.html';
    return;
  }

  const card = btn.closest('.wish-card');
  const error = card?.querySelector('.grant-error');
  if (error) {
    error.hidden = true;
    error.textContent = '';
  }

  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = GRANTING_LABEL;

  try {
    await apiService.grantWish(btn.dataset.id, token);
  } catch (err) {
    console.error('Error granting wish:', err);
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = GRANT_LABEL;
    if (error) {
      error.textContent = `Failed to grant wish: ${err.message || 'Unknown error'}`;
      error.hidden = false;
    }
    return;
  }

  alert('Thank you for your generosity! Wish granted! 🎁');
  await loadWishes(); // Refresh so the granted wish disappears
}

async function loadWishes() {
  if (!wishesContainer) return;

  showLoading();

  try {
    const wishes = await apiService.getWishes();
    if (!Array.isArray(wishes)) throw new Error('Unexpected response from server');

    const availableWishes = wishes.filter(w => !w.granted);

    if (availableWishes.length === 0) {
      showMessage('no-wishes', 'All wishes have been granted! Stay tuned for more.');
      return;
    }

    wishesContainer.replaceChildren(...availableWishes.map(createWishCard));
  } catch (err) {
    console.error('Error loading wishes:', err);
    showMessage('error', 'Failed to load wishes. Please try again later.');
  }
}

if (wishesContainer) {
  // Single delegated listener survives re-renders
  wishesContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.grant-wish-btn');
    if (btn) handleGrant(btn);
  });
}

document.addEventListener('DOMContentLoaded', loadWishes);
