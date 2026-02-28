const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../src/app');
const AuthUser = require('../src/models/AuthUser');

jest.mock('../src/services/userServiceClient');
const { publishUserRegistered } = require('../src/services/userServiceClient');
publishUserRegistered.mockResolvedValue();

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.connection.close();
});

afterEach(async () => {
  await AuthUser.deleteMany({});
  jest.clearAllMocks();
});

// ─── Helpers ──────────────────────────────────────────────────────────────────
const validUser = {
  email: 'john@example.com',
  password: 'Password1',
  firstName: 'John',
  lastName: 'Doe',
};

const registerUser = () =>
  request(app).post('/api/auth/register').send(validUser);

// ─── Health ───────────────────────────────────────────────────────────────────
describe('GET /health', () => {
  it('returns service status', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.service).toBe('auth-service');
  });
});

// ─── Register ─────────────────────────────────────────────────────────────────
describe('POST /api/auth/register', () => {
  it('registers a new user and returns tokens', async () => {
    const res = await registerUser();
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.refreshToken).toBeDefined();
    expect(res.body.user.email).toBe(validUser.email);
  });

  it('publishes USER_REGISTERED event to SQS after registration', async () => {
    await registerUser();
    expect(publishUserRegistered).toHaveBeenCalledWith(
      expect.objectContaining({ email: validUser.email })
    );
  });

  it('rejects duplicate email with 409', async () => {
    await registerUser();
    const res = await registerUser();
    expect(res.status).toBe(409);
  });

  it('rejects weak password', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validUser, password: 'weak' });
    expect(res.status).toBe(400);
  });

  it('rejects missing fields', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'test@test.com' });
    expect(res.status).toBe(400);
  });
});

// ─── Login ────────────────────────────────────────────────────────────────────
describe('POST /api/auth/login', () => {
  beforeEach(async () => { await registerUser(); });

  it('logs in with correct credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeDefined();
  });

  it('rejects wrong password with 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: 'WrongPass1' });
    expect(res.status).toBe(401);
  });

  it('does not reveal whether email exists', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ghost@example.com', password: 'Password1' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Invalid email or password');
  });

  it('locks account after 5 failed attempts', async () => {
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/api/auth/login')
        .send({ email: validUser.email, password: 'Wrong1' });
    }
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/locked/i);
  });
});

// ─── Validate Token ───────────────────────────────────────────────────────────
describe('POST /api/auth/validate', () => {
  let accessToken;

  beforeEach(async () => {
    const res = await registerUser();
    accessToken = res.body.accessToken;
  });

  it('validates a good token', async () => {
    const res = await request(app)
      .post('/api/auth/validate')
      .set('x-internal-secret', process.env.INTERNAL_SERVICE_SECRET)
      .send({ token: accessToken });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.user.email).toBe(validUser.email);
  });

  it('rejects without internal secret', async () => {
    const res = await request(app)
      .post('/api/auth/validate')
      .send({ token: accessToken });
    expect(res.status).toBe(401);
  });

  it('rejects a tampered token', async () => {
    const res = await request(app)
      .post('/api/auth/validate')
      .set('x-internal-secret', process.env.INTERNAL_SERVICE_SECRET)
      .send({ token: accessToken + 'tampered' });
    expect(res.status).toBe(401);
  });
});

// ─── Refresh Token ────────────────────────────────────────────────────────────
describe('POST /api/auth/refresh', () => {
  it('issues new tokens with a valid refresh token', async () => {
    const { body } = await registerUser();
    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: body.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.refreshToken).toBeDefined();
    // New refresh token should differ (rotation)
    expect(res.body.refreshToken).not.toBe(body.refreshToken);
  });

  it('rejects a revoked refresh token (used twice)', async () => {
    const { body } = await registerUser();
    await request(app).post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
    // Second use should fail
    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: body.refreshToken });
    expect(res.status).toBe(401);
  });
});
