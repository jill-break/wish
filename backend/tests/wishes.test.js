const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const app = require('../app');
const Wish = require('../models/Wish');
const db = require('./helpers/db');
const { resetAllRateLimits } = require('../middleware/rateLimit');

process.env.JWT_SECRET = 'test-secret';

const sampleWish = {
  title: 'A New Bicycle',
  description: 'Red, with a bell',
  priceRange: '$50 - $100',
  imageUrl: 'https://example.com/bike.png',
  expectedDate: '2026-12-25',
  contactInfo: 'alice@example.com',
};

beforeAll(db.connect);
afterEach(db.clear);
afterEach(resetAllRateLimits);
afterAll(db.disconnect);

// Registers a user through the API and returns { id, token }.
async function createUser(name) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name, email: `${name.toLowerCase()}@example.com`, password: 'password123' });
  return { id: res.body.user.id, token: res.body.token };
}

const createWish = (token, body = sampleWish) =>
  request(app).post('/api/wishes').set('x-auth-token', token).send(body);

const grant = (id, token) => {
  const req = request(app).patch(`/api/wishes/${id}/grant`);
  return token ? req.set('x-auth-token', token) : req;
};

describe('POST /api/wishes', () => {
  it('creates a wish owned by the authenticated user', async () => {
    const alice = await createUser('Alice');
    const res = await createWish(alice.token);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      title: sampleWish.title,
      description: sampleWish.description,
      priceRange: sampleWish.priceRange,
      user: alice.id,
      granted: false,
      grantor: null,
    });
    expect(await Wish.countDocuments()).toBe(1);
  });

  it('ignores user, granted and grantor fields supplied in the body', async () => {
    const alice = await createUser('Alice');
    const bob = await createUser('Bob');
    const res = await createWish(alice.token, {
      ...sampleWish,
      user: bob.id,
      granted: true,
      grantor: bob.id,
    });

    expect(res.status).toBe(201);
    expect(res.body.user).toBe(alice.id);
    expect(res.body.granted).toBe(false);
    expect(res.body.grantor).toBeNull();
  });

  it('returns 400 when required fields are missing', async () => {
    const alice = await createUser('Alice');
    const res = await createWish(alice.token, { title: 'Only a title' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Error creating wish');
    expect(await Wish.countDocuments()).toBe(0);
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).post('/api/wishes').send(sampleWish);

    expect(res.status).toBe(401);
    expect(await Wish.countDocuments()).toBe(0);
  });
});

describe('GET /api/wishes', () => {
  const PUBLIC_KEYS = [
    '_id',
    'createdAt',
    'description',
    'expectedDate',
    'granted',
    'imageUrl',
    'priceRange',
    'title',
    'user',
  ];
  const PRIVATE_KEYS = [...PUBLIC_KEYS, 'contactInfo', 'grantor'].sort();

  const list = (token) => {
    const req = request(app).get('/api/wishes');
    return token ? req.set('x-auth-token', token) : req;
  };

  it('returns an empty array when there are no wishes', async () => {
    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('lists all wishes with only the owner name populated', async () => {
    const alice = await createUser('Alice');
    const bob = await createUser('Bob');
    await createWish(alice.token);
    await createWish(bob.token, { ...sampleWish, title: 'A Puppy' });

    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.map((w) => w.title).sort()).toEqual(['A New Bicycle', 'A Puppy']);
    for (const wish of res.body) {
      expect(Object.keys(wish.user).sort()).toEqual(['_id', 'name']);
    }
  });

  describe('field visibility', () => {
    let alice; // owner
    let bob; // grantor
    let carol; // unrelated signed-in user
    let openId;
    let grantedId;

    const byId = (res, id) => res.body.find((w) => w._id === id);

    beforeEach(async () => {
      alice = await createUser('Alice');
      bob = await createUser('Bob');
      carol = await createUser('Carol');
      openId = (await createWish(alice.token, { ...sampleWish, title: 'Open wish' })).body._id;
      grantedId = (await createWish(alice.token, { ...sampleWish, title: 'Granted wish' })).body._id;
      await grant(grantedId, bob.token);
    });

    it('never exposes contactInfo or the grantor to unauthenticated requests', async () => {
      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      for (const wish of res.body) {
        expect(Object.keys(wish).sort()).toEqual(PUBLIC_KEYS);
      }
      // Belt and braces: the values must not appear anywhere in the payload.
      expect(res.text).not.toContain(sampleWish.contactInfo);
      expect(res.text).not.toContain(bob.id);
      expect(res.text).not.toContain('Bob');
    });

    it('still tells unauthenticated requests which wishes are granted', async () => {
      const res = await list();

      expect(byId(res, openId).granted).toBe(false);
      expect(byId(res, grantedId).granted).toBe(true);
    });

    it('hides contactInfo and the grantor from a signed-in user who is not a party to the wish', async () => {
      const res = await list(carol.token);

      expect(res.status).toBe(200);
      for (const wish of res.body) {
        expect(Object.keys(wish).sort()).toEqual(PUBLIC_KEYS);
      }
      expect(res.text).not.toContain(sampleWish.contactInfo);
      expect(res.text).not.toContain(bob.id);
    });

    it('shows the owner their contactInfo and who granted their wish', async () => {
      const res = await list(alice.token);

      const granted = byId(res, grantedId);
      expect(Object.keys(granted).sort()).toEqual(PRIVATE_KEYS);
      expect(granted.contactInfo).toBe(sampleWish.contactInfo);
      expect(granted.grantor).toEqual({ _id: bob.id, name: 'Bob' });

      const open = byId(res, openId);
      expect(open.contactInfo).toBe(sampleWish.contactInfo);
      expect(open.grantor).toBeNull();
    });

    it('shows the grantor the contactInfo only for the wish they granted', async () => {
      const res = await list(bob.token);

      const granted = byId(res, grantedId);
      expect(granted.contactInfo).toBe(sampleWish.contactInfo);
      expect(granted.grantor).toEqual({ _id: bob.id, name: 'Bob' });

      expect(Object.keys(byId(res, openId)).sort()).toEqual(PUBLIC_KEYS);
    });

    it('never includes user emails or password hashes, even for parties to the wish', async () => {
      for (const token of [undefined, alice.token, bob.token, carol.token]) {
        const res = await list(token);

        expect(res.text).not.toContain('bob@example.com');
        expect(res.text).not.toContain('password');
        for (const wish of res.body) {
          expect(Object.keys(wish.user).sort()).toEqual(['_id', 'name']);
          if (wish.grantor) expect(Object.keys(wish.grantor).sort()).toEqual(['_id', 'name']);
        }
      }
    });

    it('treats a malformed token as anonymous instead of failing', async () => {
      const res = await list('not-a-jwt');

      expect(res.status).toBe(200);
      for (const wish of res.body) {
        expect(Object.keys(wish).sort()).toEqual(PUBLIC_KEYS);
      }
    });

    it('treats a token signed with the wrong secret as anonymous', async () => {
      const forged = jwt.sign({ user: { id: alice.id } }, 'wrong-secret');
      const res = await list(forged);

      expect(res.status).toBe(200);
      for (const wish of res.body) {
        expect(Object.keys(wish).sort()).toEqual(PUBLIC_KEYS);
      }
    });

    it('treats an expired token as anonymous', async () => {
      const expired = jwt.sign({ user: { id: alice.id } }, process.env.JWT_SECRET, { expiresIn: -10 });
      const res = await list(expired);

      expect(res.status).toBe(200);
      for (const wish of res.body) {
        expect(Object.keys(wish).sort()).toEqual(PUBLIC_KEYS);
      }
    });

    it('does not leak wishes whose owner account no longer exists', async () => {
      await mongoose.model('User').deleteOne({ _id: alice.id });

      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      for (const wish of res.body) {
        expect(wish.user).toBeNull();
        expect(wish).not.toHaveProperty('contactInfo');
        expect(wish).not.toHaveProperty('grantor');
      }
    });
  });

  it('returns 500 with a generic message when the query fails', async () => {
    const spy = jest.spyOn(Wish, 'find').mockImplementation(() => {
      throw new Error('db down');
    });
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});

    const res = await list();

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Error fetching wishes' });
    spy.mockRestore();
    log.mockRestore();
  });
});

describe('GET /api/wishes/me', () => {
  it("returns only the authenticated user's wishes", async () => {
    const alice = await createUser('Alice');
    const bob = await createUser('Bob');
    await createWish(alice.token);
    await createWish(bob.token, { ...sampleWish, title: "Bob's wish" });

    const res = await request(app).get('/api/wishes/me').set('x-auth-token', alice.token);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].title).toBe(sampleWish.title);
    expect(res.body[0].user).toBe(alice.id);
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/wishes/me');
    expect(res.status).toBe(401);
  });
});

describe('PATCH /api/wishes/:id/grant', () => {
  let alice;
  let bob;
  let wishId;

  beforeEach(async () => {
    alice = await createUser('Alice');
    bob = await createUser('Bob');
    wishId = (await createWish(alice.token)).body._id;
  });

  it("grants another user's wish and records the grantor", async () => {
    const res = await grant(wishId, bob.token);

    expect(res.status).toBe(200);
    expect(res.body.granted).toBe(true);
    expect(res.body.grantor).toBe(bob.id);

    const stored = await Wish.findById(wishId);
    expect(stored.granted).toBe(true);
    expect(stored.grantor.toString()).toBe(bob.id);
  });

  it('refuses to let a user grant their own wish', async () => {
    const res = await grant(wishId, alice.token);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('You cannot grant your own wish!');
    expect((await Wish.findById(wishId)).granted).toBe(false);
  });

  it('refuses to grant an already-granted wish and keeps the original grantor', async () => {
    const carol = await createUser('Carol');
    await grant(wishId, bob.token);

    const res = await grant(wishId, carol.token);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Wish already granted');
    expect((await Wish.findById(wishId)).grantor.toString()).toBe(bob.id);
  });

  it('refuses a second grant by the same grantor', async () => {
    await grant(wishId, bob.token);
    const res = await grant(wishId, bob.token);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Wish already granted');
  });

  it('lets exactly one of several concurrent grant attempts succeed', async () => {
    const carol = await createUser('Carol');
    const dave = await createUser('Dave');

    const results = await Promise.all(
      [bob, carol, dave].map((u) => grant(wishId, u.token))
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400)).toHaveLength(2);
  });

  it('returns 404 for a well-formed ID that does not exist', async () => {
    const missingId = new mongoose.Types.ObjectId().toString();
    const res = await grant(missingId, bob.token);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Wish not found');
  });

  it.each(['not-an-id', '123', 'zzzzzzzzzzzzzzzzzzzzzzzz'])(
    'returns 400 for the malformed ID %p',
    async (badId) => {
      const res = await grant(badId, bob.token);

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Invalid wish ID');
    }
  );

  it('returns 404 when the ID segment is missing', async () => {
    const res = await request(app)
      .patch('/api/wishes//grant')
      .set('x-auth-token', bob.token);

    expect(res.status).toBe(404);
  });

  it('returns 401 without a token and leaves the wish untouched', async () => {
    const res = await grant(wishId);

    expect(res.status).toBe(401);
    expect((await Wish.findById(wishId)).granted).toBe(false);
  });
});
