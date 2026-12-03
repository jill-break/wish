const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const app = require('../app');
const Wish = require('../models/Wish');
const db = require('./helpers/db');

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
  it('returns an empty array when there are no wishes', async () => {
    const res = await request(app).get('/api/wishes');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('lists all wishes with only the owner name populated', async () => {
    const alice = await createUser('Alice');
    const bob = await createUser('Bob');
    await createWish(alice.token);
    await createWish(bob.token, { ...sampleWish, title: 'A Puppy' });

    const res = await request(app).get('/api/wishes');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.map((w) => w.title).sort()).toEqual(['A New Bicycle', 'A Puppy']);
    for (const wish of res.body) {
      expect(Object.keys(wish.user).sort()).toEqual(['_id', 'name']);
    }
  });

  describe('private fields (contactInfo, grantor)', () => {
    let alice; // owns both wishes
    let bob; // grants the bicycle
    let carol; // unrelated signed-in user
    let bikeId;
    let puppyId;

    const list = (token) => {
      const req = request(app).get('/api/wishes');
      return token ? req.set('x-auth-token', token) : req;
    };
    const byId = (res, id) => res.body.find((w) => w._id === id);

    beforeEach(async () => {
      alice = await createUser('Alice');
      bob = await createUser('Bob');
      carol = await createUser('Carol');
      bikeId = (await createWish(alice.token)).body._id;
      puppyId = (await createWish(alice.token, { ...sampleWish, title: 'A Puppy' })).body._id;
      expect((await grant(bikeId, bob.token)).status).toBe(200);
    });

    it('hides contactInfo and grantor from unauthenticated requests', async () => {
      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      for (const wish of res.body) {
        expect(wish).not.toHaveProperty('contactInfo');
        expect(wish).not.toHaveProperty('grantor');
      }
      expect(JSON.stringify(res.body)).not.toContain(sampleWish.contactInfo);
      // The public granted flag is still exposed so the UI can filter
      expect(byId(res, bikeId).granted).toBe(true);
      expect(byId(res, puppyId).granted).toBe(false);
    });

    it.each([
      ['a malformed token', 'not-a-jwt'],
      ['a token signed with the wrong secret', jwt.sign({ user: { id: 'x' } }, 'wrong-secret')],
      ['an expired token', null],
    ])('treats %s as anonymous instead of failing', async (_label, token) => {
      const badToken =
        token ?? jwt.sign({ user: { id: alice.id } }, process.env.JWT_SECRET, { expiresIn: -10 });
      const res = await list(badToken);

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      for (const wish of res.body) {
        expect(wish).not.toHaveProperty('contactInfo');
        expect(wish).not.toHaveProperty('grantor');
      }
    });

    it('hides contactInfo and grantor from a signed-in user who is not a party to the wish', async () => {
      const res = await list(carol.token);

      expect(res.status).toBe(200);
      for (const wish of res.body) {
        expect(wish).not.toHaveProperty('contactInfo');
        expect(wish).not.toHaveProperty('grantor');
      }
    });

    it('shows the owner their own contactInfo and who granted their wish', async () => {
      const res = await list(alice.token);

      const bike = byId(res, bikeId);
      expect(bike.contactInfo).toBe(sampleWish.contactInfo);
      expect(bike.grantor).toEqual({ _id: bob.id, name: 'Bob' });

      const puppy = byId(res, puppyId);
      expect(puppy.contactInfo).toBe(sampleWish.contactInfo);
      expect(puppy.grantor).toBeNull();
    });

    it('shows the grantor contactInfo only for the wish they granted', async () => {
      const res = await list(bob.token);

      const bike = byId(res, bikeId);
      expect(bike.contactInfo).toBe(sampleWish.contactInfo);
      expect(bike.grantor).toEqual({ _id: bob.id, name: 'Bob' });

      const puppy = byId(res, puppyId);
      expect(puppy).not.toHaveProperty('contactInfo');
      expect(puppy).not.toHaveProperty('grantor');
    });

    it("does not reveal another user's private fields to a wish owner", async () => {
      const bobsId = (await createWish(bob.token, { ...sampleWish, contactInfo: 'bob@example.com' }))
        .body._id;

      const res = await list(alice.token);

      const bobs = byId(res, bobsId);
      expect(bobs).not.toHaveProperty('contactInfo');
      expect(bobs).not.toHaveProperty('grantor');
      expect(JSON.stringify(res.body)).not.toContain('bob@example.com');
    });

    it('never exposes grantor email or password', async () => {
      const res = await list(alice.token);
      const { grantor } = byId(res, bikeId);

      expect(Object.keys(grantor).sort()).toEqual(['_id', 'name']);
    });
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
