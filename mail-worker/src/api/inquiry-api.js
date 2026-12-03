import app from '../hono/hono';
import result from '../model/result';
import inquiryService from '../service/inquiry-service';

// Public inquiry endpoint for the aircoolerchina.com form. Its public URL
// is POST /api/inquiry, but src/index.js strips the /api prefix before the
// request reaches this app, so the route is registered as /inquiry, like
// every other route in this codebase. The path is listed in the security
// middleware exclude list instead of living under /public/, so no public
// token is ever exposed to the browser. Only POST JSON from the two site
// origins is accepted. OPTIONS preflight is answered by the app-wide cors
// middleware registered in hono/hono.js; this handler enforces the origin
// allowlist on the actual submission.
const ALLOWED_ORIGINS = [
	'https://www.aircoolerchina.com',
	'https://aircoolerchina.com'
];

app.post('/inquiry', async (c) => {
	const origin = c.req.header('Origin') || '';
	if (origin && !ALLOWED_ORIGINS.includes(origin)) {
		return c.json(result.fail('Origin not allowed', 403), 403);
	}
	if (origin) {
		c.header('Access-Control-Allow-Origin', origin);
	}
	let params;
	try {
		params = await c.req.json();
	} catch (e) {
		return c.json(result.fail('Invalid JSON body', 400), 400);
	}
	try {
		await inquiryService.checkRateLimit(c);
		const values = inquiryService.validate(params);
		const sent = await inquiryService.send(c, values);
		return c.json(result.ok(sent));
	} catch (err) {
		if (err.name === 'BizError') {
			return c.json(result.fail(err.message, err.code), err.code);
		}
		throw err;
	}
});
