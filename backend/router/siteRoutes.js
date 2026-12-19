const express = require('express');
const siteController = require('../controllers/siteController');
const { protect } = require('../middleware/authMiddleware');

// Mounted at /api/v1 (see router/index.js)
const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: Sites
 *     description: >-
 *       Caddyfile blocks (sites, snippets, global options) attached to servers.
 *       A server in "sites" mode runs the composition of its enabled sites.
 * components:
 *   schemas:
 *     Site:
 *       type: object
 *       properties:
 *         id: { type: string }
 *         name: { type: string, description: "Defaults to the block's address list" }
 *         kind: { type: string, enum: [global, snippet, site], description: "Follows from the text" }
 *         caddyfile: { type: string, description: "Exactly one top-level Caddyfile block" }
 *         description: { type: string }
 *         locked: { type: boolean, description: "Cannot be deleted, detached or disabled" }
 *         servers:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               serverId: { type: string }
 *               enabled: { type: boolean }
 */

/**
 * @swagger
 * /api/v1/sites:
 *   get:
 *     summary: List all sites with the servers they are attached to
 *     tags: [Sites]
 *     responses:
 *       200: { description: Sites }
 *   post:
 *     summary: Create a site
 *     tags: [Sites]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Site' }
 *     responses:
 *       201: { description: Created }
 *       400: { description: Not exactly one valid block }
 *       409: { description: Second global options block on a server }
 */
router.route('/sites')
  .get(protect, siteController.listSites)
  .post(protect, siteController.createSite);

/**
 * @swagger
 * /api/v1/sites/{id}:
 *   get:
 *     summary: Get a site
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: Site }
 *       404: { description: Not found }
 *   put:
 *     summary: Update a site; "servers", if given, replaces its attachments
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Site' }
 *     responses:
 *       200: { description: Updated }
 *       409: { description: Locked, or second global options block }
 *   delete:
 *     summary: Delete a site (not when locked)
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: Deleted }
 *       409: { description: Locked }
 */
router.route('/sites/:id')
  .get(protect, siteController.getSite)
  .put(protect, siteController.updateSite)
  .delete(protect, siteController.deleteSite);

/**
 * @swagger
 * /api/v1/sites/{id}/servers/{serverId}:
 *   put:
 *     summary: Attach a site to a server, or enable/disable it there
 *     tags: [Sites]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: serverId, required: true, schema: { type: string } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, properties: { enabled: { type: boolean, default: true } } }
 *     responses:
 *       200: { description: Site with its attachments }
 *   delete:
 *     summary: Detach a site from a server (not when locked)
 *     tags: [Sites]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: serverId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Site with its attachments }
 */
router.route('/sites/:id/servers/:serverId')
  .put(protect, siteController.setSiteServer)
  .delete(protect, siteController.removeSiteServer);

/**
 * @swagger
 * /api/v1/caddy/servers/{id}/sites:
 *   get:
 *     summary: Sites attached to a server, with "enabled" for that server
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: Sites }
 */
router.get('/caddy/servers/:id/sites', protect, siteController.listServerSites);

/**
 * @swagger
 * /api/v1/caddy/servers/{id}/sites/preview:
 *   get:
 *     summary: Compose and adapt the server's enabled sites without applying
 *     description: >-
 *       Returns the composed Caddyfile, the resulting JSON (or the adapt error,
 *       mapped to a site and line), the running config and whether they match.
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: Preview }
 */
router.get('/caddy/servers/:id/sites/preview', protect, siteController.previewServerSites);

/**
 * @swagger
 * /api/v1/caddy/servers/{id}/sites/apply:
 *   post:
 *     summary: Compose the server's enabled sites and load them into Caddy
 *     description: >-
 *       Replaces the server's whole running config. The server must be in
 *       "sites" mode. Refused if it would move the admin API listen address,
 *       unless force is true.
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, properties: { force: { type: boolean } } }
 *     responses:
 *       200: { description: Applied }
 *       409: { description: Not in sites mode, no sites, or admin address would change }
 *       422: { description: Caddy rejected the Caddyfile or the config }
 */
router.post('/caddy/servers/:id/sites/apply', protect, siteController.applyServerSites);

/**
 * @swagger
 * /api/v1/caddy/servers/{id}/sites/import:
 *   post:
 *     summary: Split a Caddyfile into sites attached to the server
 *     tags: [Sites]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [caddyfile]
 *             properties:
 *               caddyfile: { type: string }
 *               dryRun: { type: boolean, description: "Only return the blocks found" }
 *               enabled: { type: boolean, default: true }
 *     responses:
 *       200: { description: Dry run result }
 *       201: { description: Sites created }
 */
router.post('/caddy/servers/:id/sites/import', protect, siteController.importServerSites);

module.exports = router;
