import zlib from 'node:zlib'

const SPEC = {
	bg: [0x14, 0x14, 0x14],
	stem: [0xe5, 0xc0, 0x7b],
	left: [0x61, 0xaf, 0xef],
	right: [0x7e, 0xc6, 0x99],
	splitY: 0.53,
	botY: 0.80,
	topY: 0.22,
	spread: 0.24,
	strokeR: 0.048,
	nodeOuter: 0.078,
	nodeInner: 0.034
}

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
	let c = i
	for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
	CRC_TABLE[i] = c >>> 0
}

function hex (rgb) {
	return `#${rgb.map(n => n.toString(16).padStart(2, '0')).join('')}`
}

function crc32 (buf) {
	let c = 0xffffffff
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
	return (c ^ 0xffffffff) >>> 0
}

function pngChunk (type, data) {
	const len = Buffer.allocUnsafe(4)
	len.writeUInt32BE(data.length, 0)
	const typeBuf = Buffer.from(type, 'ascii')
	const crcBuf = Buffer.allocUnsafe(4)
	crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
	return Buffer.concat([len, typeBuf, data, crcBuf])
}

function encodePng (width, height, rgba) {
	const stride = width * 4 + 1
	const raw = Buffer.allocUnsafe(stride * height)
	for (let y = 0; y < height; y++) {
		raw[y * stride] = 0
		rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4)
	}
	const ihdr = Buffer.allocUnsafe(13)
	ihdr.writeUInt32BE(width, 0)
	ihdr.writeUInt32BE(height, 4)
	ihdr[8] = 8
	ihdr[9] = 6
	ihdr[10] = 0
	ihdr[11] = 0
	ihdr[12] = 0
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		pngChunk('IHDR', ihdr),
		pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
		pngChunk('IEND', Buffer.alloc(0))
	])
}

function distSegment (px, py, ax, ay, bx, by) {
	const vx = bx - ax
	const vy = by - ay
	const wx = px - ax
	const wy = py - ay
	const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)))
	return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

function blendOver (dst, idx, [r, g, b], a) {
	if (a <= 0) return
	const sa = a / 255
	const da = dst[idx + 3] / 255
	const outA = sa + da * (1 - sa)
	if (outA <= 0) return
	dst[idx] = Math.round((r * sa + dst[idx] * da * (1 - sa)) / outA)
	dst[idx + 1] = Math.round((g * sa + dst[idx + 1] * da * (1 - sa)) / outA)
	dst[idx + 2] = Math.round((b * sa + dst[idx + 2] * da * (1 - sa)) / outA)
	dst[idx + 3] = Math.round(outA * 255)
}

function cov (d, aa) {
	return Math.max(0, Math.min(1, 0.5 - d / aa))
}

/** Rasterizes the wye icon to an anti-aliased RGBA PNG buffer. */
export function renderIconPng (size) {
	const buf = Buffer.alloc(size * size * 4)
	const aa = 1.0 / size
	const leftX = 0.5 - SPEC.spread
	const rightX = 0.5 + SPEC.spread
	for (let py = 0; py < size; py++) {
		const y = (py + 0.5) / size
		for (let px = 0; px < size; px++) {
			const x = (px + 0.5) / size
			const idx = (py * size + px) * 4
			buf[idx] = SPEC.bg[0]
			buf[idx + 1] = SPEC.bg[1]
			buf[idx + 2] = SPEC.bg[2]
			buf[idx + 3] = 0xff
			const dBotDot = Math.hypot(x - 0.5, y - SPEC.botY)
			const dLeftDot = Math.hypot(x - leftX, y - SPEC.topY)
			const dRightDot = Math.hypot(x - rightX, y - SPEC.topY)
			const dCenterDot = Math.hypot(x - 0.5, y - SPEC.splitY)
			const dStem = Math.min(distSegment(x, y, 0.5, SPEC.botY, 0.5, SPEC.splitY) - SPEC.strokeR, dBotDot - SPEC.nodeOuter, dCenterDot - SPEC.nodeOuter)
			const dLeft = Math.min(distSegment(x, y, 0.5, SPEC.splitY, leftX, SPEC.topY) - SPEC.strokeR, dLeftDot - SPEC.nodeOuter)
			const dRight = Math.min(distSegment(x, y, 0.5, SPEC.splitY, rightX, SPEC.topY) - SPEC.strokeR, dRightDot - SPEC.nodeOuter)
			const forkCov = cov(Math.min(dLeft, dRight), aa)
			if (forkCov > 0) {
				const t = Math.max(0, Math.min(1, 0.5 + (x - 0.5) / aa))
				blendOver(buf, idx, [
					Math.round(SPEC.left[0] * (1 - t) + SPEC.right[0] * t),
					Math.round(SPEC.left[1] * (1 - t) + SPEC.right[1] * t),
					Math.round(SPEC.left[2] * (1 - t) + SPEC.right[2] * t)
				], forkCov * 255)
			}
			blendOver(buf, idx, SPEC.stem, cov(dStem, aa) * 255)
			if (size >= 32) {
				const dHole = Math.min(dBotDot, dLeftDot, dRightDot, dCenterDot) - SPEC.nodeInner
				blendOver(buf, idx, SPEC.bg, cov(dHole, aa) * 255)
			}
		}
	}
	return encodePng(size, size, buf)
}

/** Wraps one or more PNG icon buffers into an ICO container. */
export function renderIco (images) {
	const count = images.length
	const header = Buffer.alloc(6 + count * 16)
	header.writeUInt16LE(1, 2)
	header.writeUInt16LE(count, 4)
	let offset = header.length
	for (let i = 0; i < count; i++) {
		const { size, png } = images[i]
		const entry = 6 + i * 16
		header[entry] = size >= 256 ? 0 : size
		header[entry + 1] = size >= 256 ? 0 : size
		header.writeUInt16LE(1, entry + 4)
		header.writeUInt16LE(32, entry + 6)
		header.writeUInt32LE(png.length, entry + 8)
		header.writeUInt32LE(offset, entry + 12)
		offset += png.length
	}
	return Buffer.concat([header, ...images.map(img => img.png)])
}

/** Emits the vector SVG favicon from the same canonical geometry. */
export function renderIconSvg () {
	const s = 100
	const splitY = +(SPEC.splitY * s).toFixed(2)
	const botY = +(SPEC.botY * s).toFixed(2)
	const topY = +(SPEC.topY * s).toFixed(2)
	const leftX = +((0.5 - SPEC.spread) * s).toFixed(2)
	const rightX = +((0.5 + SPEC.spread) * s).toFixed(2)
	const strokeW = +(SPEC.strokeR * 2 * s).toFixed(2)
	const ringR = +(((SPEC.nodeOuter + SPEC.nodeInner) / 2) * s).toFixed(2)
	const ringW = +((SPEC.nodeOuter - SPEC.nodeInner) * s).toFixed(2)
	const bg = hex(SPEC.bg)
	return Buffer.from([
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}">`,
		`<defs>`,
		`<clipPath id="l"><rect width="${s / 2}" height="${s}"/></clipPath>`,
		`<clipPath id="r"><rect x="${s / 2}" width="${s / 2}" height="${s}"/></clipPath>`,
		`</defs>`,
		`<rect width="${s}" height="${s}" fill="${bg}"/>`,
		`<line x1="50" y1="${splitY}" x2="${leftX}" y2="${topY}" stroke="${hex(SPEC.left)}" stroke-width="${strokeW}" stroke-linecap="round" clip-path="url(#l)"/>`,
		`<line x1="50" y1="${splitY}" x2="${rightX}" y2="${topY}" stroke="${hex(SPEC.right)}" stroke-width="${strokeW}" stroke-linecap="round" clip-path="url(#r)"/>`,
		`<line x1="50" y1="${botY}" x2="50" y2="${splitY}" stroke="${hex(SPEC.stem)}" stroke-width="${strokeW}" stroke-linecap="round"/>`,
		`<circle cx="${leftX}" cy="${topY}" r="${ringR}" fill="${bg}" stroke="${hex(SPEC.left)}" stroke-width="${ringW}"/>`,
		`<circle cx="${rightX}" cy="${topY}" r="${ringR}" fill="${bg}" stroke="${hex(SPEC.right)}" stroke-width="${ringW}"/>`,
		`<circle cx="50" cy="${botY}" r="${ringR}" fill="${bg}" stroke="${hex(SPEC.stem)}" stroke-width="${ringW}"/>`,
		`<circle cx="50" cy="${splitY}" r="${ringR}" fill="${bg}" stroke="${hex(SPEC.stem)}" stroke-width="${ringW}"/>`,
		`</svg>`
	].join(''))
}
