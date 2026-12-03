import apiService from '../scripts/apiService.js';

const wishesContainer = document.getElementById("grantor-wishes");

const PLACEHOLDER_IMAGE = 'https://via.placeholder.com/400x200?text=MyWish';
const GRANT_LABEL = 'Grant This Wish 🎁';
const LOGIN_PATH = '../login/login.html';

// Only allow http(s) image URLs; anything else (javascript:, data:, etc.) falls back to the placeholder.
function safeImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return PLACEHOLDER_IMAGE;
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : PLACEHOLDER_IMAGE;
  } catch {
    return PLACEHOLDER_IMAGE;
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function showMessage(className, text) {
  wishesContainer.replaceChildren(el('p', className, text));
}

function showLoading() {
  const loader = el('div', 'loader-container');
  loader.append(el('div', 'spinner'), el('p', null, 'Searching for wishes...'));
  wishesContainer.replaceChildren(loader);
}

function buildWishCard(wish) {
  const card = el('div', 'wish-card');
  card.dataset.id = wish._id;

  const img = el('img', 'gift-image');
  img.src = safeImageUrl(wish.imageUrl);
  img.alt = wish.title || 'Wish image';

  const content = el('div', 'wish-card-content');
  const btn = el('button', 'grant-wish-btn', GRANT_LABEL);
  btn.type = 'button';
  btn.dataset.id = wish._id;

  const status = el('p', 'grant-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  content.append(
    el('div', 'wish-meta', `Wisher: ${wish.user?.name || 'Anonymous'}`),
    el('h3', null, wish.title),
    el('p', 'price', wish.priceRange),
    el('p', null, wish.description),
    btn,
    status,
  );

  card.append(img, content);
  return card;
}

async function handleGrant(btn) {
  const card = btn.closest('.wish-card');
  const status = card?.querySelector('.grant-status');
  const wishId = btn.dataset.id;
  const token = localStorage.getItem('token');

  if (!token) {
    alert('Please login to grant a wish!');
    window.location.href = LOGIN_PATH;
    return;
  }

  // Loading state
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = 'Granting...';
  if (status) {
    status.className = 'grant-status';
    status.textContent = '';
  }

  try {
    await apiService.grantWish(wishId, token);

    btn.textContent = '✅ Wish Granted!';
    btn.removeAttribute('aria-busy');
    if (status) {
      status.className = 'grant-status success';
      status.textContent = 'Thank you for your generosity! Contact the wisher to arrange delivery.';
    }
    card?.classList.add('granted');
  } catch (err) {
    console.error('Error granting wish:', err);

    if (err.status === 401) {
      localStorage.removeItem('token');
      alert('Your session has expired. Please login again.');
      window.location.href = LOGIN_PATH;
      return;
    }

    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = GRANT_LABEL;
    if (status) {
      status.className = 'grant-status error';
      status.textContent = `Failed to grant wish: ${err.message || 'Unknown error'}`;
    }
  }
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

    wishesContainer.replaceChildren(...availableWishes.map(buildWishCard));
  } catch (err) {
    console.error('Error loading wishes:', err);
    showMessage('error', 'Failed to load wishes. Please try again later.');
  }
}

// Single delegated listener so it survives re-renders and isn't duplicated.
if (wishesContainer) {
  wishesContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.grant-wish-btn');
    if (btn && !btn.disabled) handleGrant(btn);
  });
}

document.addEventListener('DOMContentLoaded', loadWishes);
