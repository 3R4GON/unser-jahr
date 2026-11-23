// Kachel-Server-Attrappe für Tests: liefert PNG-Kacheln mit Gitter; zählt Anfragen.
import http from 'node:http';
import sharp from 'sharp';
import { freePort } from './harness.mjs';

export async function startTileMock(opts = {}) {
	const port = await freePort();
	const hits = [];
	const server = http.createServer(async (req, res) => {
		hits.push({ url: req.url, ua: req.headers['user-agent'] });
		const m = /^\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(req.url);
		if (opts.mode === 'html') {
			res.writeHead(200, { 'content-type': 'image/png' });
			return res.end('<script>alert(1)</script>');
		}
		if (opts.mode === 'huge') {
			res.writeHead(200, { 'content-type': 'image/png' });
			return res.end(Buffer.alloc(3 * 1024 * 1024, 0x89));
		}
		if (opts.mode === 'redirect') {
			res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
			return res.end();
		}
		if (!m) return res.writeHead(404).end();
		const [, z, x, y] = m;
		const hue = (Number(x) * 37 + Number(y) * 61) % 360;
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="hsl(${hue},35%,86%)"/><path d="M0 0H256V256" fill="none" stroke="#9a9" stroke-width="2"/><text x="10" y="30" font-size="16" fill="#555">${z}/${x}/${y}</text></svg>`;
		const png = await sharp(Buffer.from(svg)).png().toBuffer();
		res.writeHead(200, { 'content-type': 'image/png' });
		res.end(png);
	});
	await new Promise((r) => server.listen(port, '127.0.0.1', r));
	return { url: `http://127.0.0.1:${port}/{z}/{x}/{y}.png`, hits, stop: () => server.close() };
}
