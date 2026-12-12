// Preloaded before application imports in unit and integration test processes.
// Tests must never load the developer's .env or inherit live service credentials.
import dotenv from 'dotenv';

dotenv.config = () => ({ parsed: {} });
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_SECRET: 'local-only-test-key',
  NOTION_KEY: 'unused',
  NOTION_DATABASE_ID: 'unused-test-database',
  MONGO_URI: 'mongodb://127.0.0.1:1/isolated-test',
});
for (const name of ['HABITICA_API_KEY', 'HABITICA_USER_ID', 'ENCRYPTION_KEY',
  'AI_RESUMPTION_KEYRING', 'AI_RESUMPTION_ACTIVE_KEY_ID', 'AI_RESUMPTION_MODEL', 'AI_RESUMPTION_ENABLED',
  'GOOGLE_CLIENT_ID', 'AUDIT_MONGO_URI', 'FRONTEND_ORIGINS', 'HOST', 'PORT', 'DOTENV_KEY']) {
  delete process.env[name];
}
