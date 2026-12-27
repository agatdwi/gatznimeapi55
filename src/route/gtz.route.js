const express = require('express');
const router = express.Router();
const controller = require('../controllers/gtz.controller');

router.get('/home', controller.home);
router.get('/catalog', controller.catalog);
router.get('/ongoing', controller.ongoing);
router.get('/popular', controller.popular);
router.get('/complete', controller.complete);
router.get('/upcoming', controller.upcoming);
router.get('/azlists', controller.azlists);
router.get('/blog', controller.blog);
router.get('/blog/:slug', controller.blogDetail);
router.get('/studio/:slug', controller.studio);
router.get('/cast/:slug', controller.cast);
router.get('/director/:slug', controller.director);
router.get('/season/:slug', controller.season);
router.get('/schedule', controller.schedule);
router.get('/genres', controller.genres);
router.get('/genre', controller.genre);
router.get('/genre/:slug', controller.genre);
router.get('/search', controller.search);
router.get('/detail', controller.detail);
router.get('/episode', controller.episode);

module.exports = router;
