const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

const databaseDirectory = __dirname;
const schemaPath = path.join(databaseDirectory, 'schema.sql');
const scrapingMigrationPath = path.join(
  databaseDirectory,
  'migrations',
  '004_scraping_module.sql'
);
const passwordResetMigrationPath = path.join(
  databaseDirectory,
  'migrations',
  '005_password_reset.sql'
);
const leadPipelineMigrationPath = path.join(
  databaseDirectory,
  'migrations',
  '006_lead_pipeline.sql'
);

async function runMigration() {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    const schemaExists = await client.query(`
      SELECT to_regclass('public.users') IS NOT NULL AS exists
    `);

    if (!schemaExists.rows[0].exists) {
      await client.query(fs.readFileSync(schemaPath, 'utf8'));
      await client.query(`
        INSERT INTO schema_migrations (name)
        VALUES ('001_schema.sql')
        ON CONFLICT (name) DO NOTHING
      `);
      console.log('Applied 001_schema.sql');
    } else {
      await client.query(`
        INSERT INTO schema_migrations (name)
        VALUES ('001_schema.sql')
        ON CONFLICT (name) DO NOTHING
      `);
      console.log('001_schema.sql already applied');
    }

    const scrapingMigration = await client.query(
      'SELECT 1 FROM schema_migrations WHERE name = $1',
      ['004_scraping_module.sql']
    );

    if (scrapingMigration.rowCount === 0) {
      await client.query(fs.readFileSync(scrapingMigrationPath, 'utf8'));
      await client.query(`
        INSERT INTO schema_migrations (name)
        VALUES ('004_scraping_module.sql')
      `);
      console.log('Applied 004_scraping_module.sql');
    } else {
      console.log('004_scraping_module.sql already applied');
    }

    const passwordResetMigration = await client.query(
      'SELECT 1 FROM schema_migrations WHERE name = $1',
      ['005_password_reset.sql']
    );

    if (passwordResetMigration.rowCount === 0) {
      await client.query(fs.readFileSync(passwordResetMigrationPath, 'utf8'));
      await client.query(`
        INSERT INTO schema_migrations (name)
        VALUES ('005_password_reset.sql')
      `);
      console.log('Applied 005_password_reset.sql');
    } else {
      console.log('005_password_reset.sql already applied');
    }

    const leadPipelineMigration = await client.query(
      'SELECT 1 FROM schema_migrations WHERE name = $1',
      ['006_lead_pipeline.sql']
    );

    if (leadPipelineMigration.rowCount === 0) {
      await client.query(fs.readFileSync(leadPipelineMigrationPath, 'utf8'));
      await client.query(`
        INSERT INTO schema_migrations (name)
        VALUES ('006_lead_pipeline.sql')
      `);
      console.log('Applied 006_lead_pipeline.sql');
    } else {
      console.log('006_lead_pipeline.sql already applied');
    }

    await client.query('COMMIT');
    console.log('Database migration completed successfully.');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Database migration failed:', error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

runMigration();
