//! The Motif-Video page. The form, the model's loading and each generation's live measurements are
//! signals here; `web/app.js` runs the two engine workers, decodes the first image, draws the
//! frames, plays the clip, and reports back through `engine` events.

mod app;
