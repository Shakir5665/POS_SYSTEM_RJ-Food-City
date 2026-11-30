// Runs before each test file. Jest only sets NODE_ENV=test when it is unset,
// so a shell that already exports NODE_ENV (e.g. after sourcing .env, which
// sets "development") would turn on behaviour the tests rely on being off,
// such as the login rate limiter. Always test as "test".
process.env.NODE_ENV = 'test'
const testDatabaseUrl = process.env.TEST_DATABASE_URL
  || 'postgresql://postgres@127.0.0.1:5432/nextill_isolated_phase4b?schema=public'
const testDatabase = new URL(testDatabaseUrl)
if (!['postgresql:', 'postgres:'].includes(testDatabase.protocol)
  || !['localhost', '127.0.0.1', '[::1]'].includes(testDatabase.hostname)
  || !testDatabase.pathname.startsWith('/nextill_isolated_')) {
  throw new Error('TEST_DATABASE_URL must point to a local nextill_isolated_ database')
}
process.env.DATABASE_URL = testDatabaseUrl
process.env.ALLOW_ISOLATED_IMPORT = 'true'
jest.setTimeout(60000)

