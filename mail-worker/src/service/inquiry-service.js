import reqUtils from '../utils/req-utils';
import BizError from '../error/biz-error';
import settingService from './setting-service';
import { Resend } from 'resend';

const ADMIN_EMAIL = 'info@aircoolerchina.com';
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_SECONDS = 3600;

const FIELDS = [
	['name', 'Name', 100],
	['company', 'Company', 200],
	['email', 'Email', 254],
	['country', 'Project country', 100],
	['city', 'Project city', 100],
	['use', 'Use', 200],
	['area', 'Area (m2)', 100],
	['height', 'Ceiling height (m)', 100],
	['airflow', 'Target airflow (CMH)', 100],
	['pressure', 'External static pressure (Pa)', 100],
	['power', 'Power supply', 200],
	['quantity', 'Quantity', 100],
	['delivery', 'Delivery place', 300],
	['message', 'Anything else', 2000]
];

const inquiryService = {

	// One IP may submit at most RATE_LIMIT_MAX inquiries per hour.
	async checkRateLimit(c) {
		if (!c.env.kv) {
			throw new BizError('Rate limit store is not available', 500);
		}
		const ip = reqUtils.getIp(c).split(',')[0].trim();
		const key = `inquiry:rl:${ip}`;
		const count = Number(await c.env.kv.get(key)) || 0;
		if (count >= RATE_LIMIT_MAX) {
			throw new BizError('Too many inquiries. Please try again later.', 429);
		}
		await c.env.kv.put(key, String(count + 1), { expirationTtl: RATE_LIMIT_WINDOW_SECONDS });
	},

	// Honeypot: the form carries a hidden "website" field that a real
	// visitor leaves empty. Anything in it is a bot submission.
	validate(params) {
		if (!params || typeof params !== 'object' || Array.isArray(params)) {
			throw new BizError('Invalid inquiry', 400);
		}
		if (params.website) {
			throw new BizError('Invalid inquiry', 400);
		}
		const values = {};
		for (const [key, label, max] of FIELDS) {
			let v = params[key];
			if (v === undefined || v === null) {
				v = '';
			}
			if (typeof v !== 'string') {
				throw new BizError(`${label} is invalid`, 400);
			}
			v = v.trim();
			if (v.length > max) {
				throw new BizError(`${label} is too long`, 400);
			}
			values[key] = v;
		}
		if (!values.name) {
			throw new BizError('Name is required', 400);
		}
		if (!values.email || values.email.indexOf('@') < 1) {
			throw new BizError('A valid email is required', 400);
		}
		return values;
	},

	// Send the inquiry to the directory operator through Resend, using
	// the per-domain token already configured in settings (settings >
	// resendTokens, keyed by domain). The Cloudflare send_email binding
	// is intentionally not used: on the Workers Free plan it only sends
	// to verified destination addresses, and info@ is not one. Resend
	// delivers to info@, which then arrives via MX / Email Routing.
	async send(c, values) {
		const { resendTokens } = await settingService.query(c);
		const resendToken = resendTokens && resendTokens['aircoolerchina.com'];
		if (!resendToken) {
			throw new BizError('Email sending is not configured', 500);
		}
		const subject = 'New inquiry from aircoolerchina.com - ' + values.name +
			(values.country ? ' (' + values.country + ')' : '');
		const lines = ['Industrial air cooler inquiry from aircoolerchina.com', ''];
		for (const [key, label] of FIELDS) {
			if (values[key]) {
				lines.push(label + ': ' + values[key]);
			}
		}
		const text = lines.join('\n');
		const esc = (s) => s
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;');
		const rows = FIELDS
			.filter(([key]) => values[key])
			.map(([key, label]) =>
				'<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top;white-space:nowrap;">' +
				esc(label) + '</td><td style="padding:4px 0;">' +
				esc(values[key]).replace(/\n/g, '<br>') + '</td></tr>'
			).join('');
		const html = '<p>Industrial air cooler inquiry from aircoolerchina.com</p><table>' + rows + '</table>';
		const resend = new Resend(resendToken);
		const { data, error } = await resend.emails.send({
			from: 'AirCoolerChina <' + ADMIN_EMAIL + '>',
			to: [ADMIN_EMAIL],
			reply_to: values.email,
			subject,
			text,
			html
		});
		if (error) {
			throw new BizError(error.message || 'Failed to send inquiry', 502);
		}
		return { messageId: data && data.id ? data.id : null };
	}
};

export default inquiryService;
