/**
 * Fig.Feed Download — motor do site (CommonJS, roda no processo principal).
 *
 * Abre um servidor só no próprio computador (localhost:47777) para a página
 * https://jvpereira.cc/#baixar conversar com o programa. Mesma API do motor
 * antigo em PowerShell: /ping, /info, /baixar, /status, /abrir, /cookies.
 *
 * - Vídeos de qualquer site: yt-dlp (o mesmo que o programa já usa).
 * - Instagram (fotos, carrosséis, stories, destaques, perfil): gallery-dl,
 *   baixado na primeira vez que for preciso (Windows e Linux).
 */
const http = require("http");
const https = require("https");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const PORTA = 47777;
const ORIGENS = ["https://jvpereira.cc", "https://www.jvpereira.cc", "http://localhost:47777", "http://127.0.0.1:47777"];
const VERSAO = "2.1";

let BIN = { ytDlpPath: "", ffmpegPath: "", jsRuntimePath: "" };
let PASTAS = { base: "", saida: "", cookies: "", gdl: "" };
let servidores = [];
let aoMudar = () => {};
const TAREFAS = new Map();

/* ---------------- utilidades ---------------- */
function log(...a) {
	console.log("[motor]", ...a);
}

function rodar(exe, args, segundos = 120) {
	return new Promise((ok) => {
		let out = "", err = "";
		let p;
		try {
			p = spawn(exe, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
		} catch (e) {
			return ok({ code: -1, out: "", err: String(e.message || e) });
		}
		const t = setTimeout(() => {
			try { p.kill(); } catch {}
			ok({ code: -1, out, err: "demorou demais para responder" });
		}, segundos * 1000);
		p.stdout.on("data", (d) => (out += d.toString("utf8")));
		p.stderr.on("data", (d) => (err += d.toString("utf8")));
		p.on("error", (e) => { clearTimeout(t); ok({ code: -1, out, err: String(e.message || e) }); });
		p.on("close", (code) => { clearTimeout(t); ok({ code, out, err }); });
	});
}

function ultimaLinha(t) {
	const ls = String(t || "").split(/\r?\n/).filter((l) => /\S/.test(l));
	if (!ls.length) return "";
	const e = ls.filter((l) => /error/i.test(l));
	return (e.length ? e[e.length - 1] : ls[ls.length - 1]).trim().slice(0, 300);
}

function erroAmigavel(txt) {
	const t = String(txt || "");
	const l = t.toLowerCase();
	if (/login|cookie|sessionid|401|403|authoriz|private|privado|rate-limit|checkpoint|challenge/.test(l)) return { erro: "login", detalhe: ultimaLinha(t) };
	if (/unsupported url|no suitable extractor/.test(l)) return { erro: "nao_suportado", detalhe: ultimaLinha(t) };
	if (/404|not found|does not exist|unavailable|removed/.test(l)) return { erro: "nao_achou", detalhe: ultimaLinha(t) };
	if (/demorou|spawn|enoent/.test(l)) return { erro: "tempo", detalhe: ultimaLinha(t) };
	return { erro: "falhou", detalhe: ultimaLinha(t) };
}

function linkOk(url) {
	if (!/^https?:\/\//i.test(url)) return false;
	let h;
	try { h = new URL(url).hostname.toLowerCase(); } catch { return false; }
	if (h === "localhost" || h.endsWith(".local") || h.endsWith(".localhost") || !h.includes(".")) return false;
	if (h.startsWith("[") || h.includes(":")) return false;
	const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if (m) {
		const a = +m[1], b = +m[2];
		if ([0, 10, 127].includes(a) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
	}
	return true;
}

const mb = (b) => (b > 0 ? Math.round((b / 1048576) * 10) / 10 : null);
const limpo = (s) => (String(s || "").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim().slice(0, 60).trim() || "download");
const temCookies = () => !!PASTAS.cookies && fs.existsSync(PASTAS.cookies);
const cookiesArgs = (qual) => (temCookies() ? [qual === "gdl" ? "-C" : "--cookies", PASTAS.cookies] : []);
const jsArgs = () => (BIN.jsRuntimePath ? ["--no-js-runtimes", "--js-runtime", BIN.jsRuntimePath] : []);
const ffArgs = () => (BIN.ffmpegPath && BIN.ffmpegPath !== "ffmpeg" ? ["--ffmpeg-location", BIN.ffmpegPath] : []);

/* ---------------- gallery-dl (Instagram) ---------------- */
async function baixarArquivo(url, destino) {
	let net = null;
	try { net = require("electron").net; } catch {}
	if (net && net.fetch) {
		const r = await net.fetch(url, { redirect: "follow" });
		if (!r.ok) throw new Error("HTTP " + r.status);
		const buf = Buffer.from(await r.arrayBuffer());
		if (buf.length < 100000) throw new Error("arquivo pequeno demais (" + buf.length + " bytes)");
		const tmp = destino + ".baixando";
		fs.writeFileSync(tmp, buf);
		for (let i = 0; i < 10; i++) {
			try { fs.renameSync(tmp, destino); return destino; } catch (e) { if (i === 9) throw e; await new Promise((ok) => setTimeout(ok, 500)); }
		}
	}
	return baixarArquivoNode(url, destino);
}

function baixarArquivoNode(url, destino, voltas = 0) {
	return new Promise((ok, falha) => {
		if (voltas > 6) return falha(new Error("redirecionamentos demais"));
		https.get(url, { headers: { "User-Agent": "FigFeed-Download" } }, (r) => {
			if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
				r.resume();
				return baixarArquivoNode(new URL(r.headers.location, url).toString(), destino, voltas + 1).then(ok, falha);
			}
			if (r.statusCode !== 200) { r.resume(); return falha(new Error("HTTP " + r.statusCode)); }
			const tmp = destino + ".baixando";
			const f = fs.createWriteStream(tmp);
			r.pipe(f);
			f.on("finish", () => f.close(() => { try { fs.renameSync(tmp, destino); ok(destino); } catch (e) { falha(e); } }));
			f.on("error", falha);
		}).on("error", falha);
	});
}

let gdlPromessa = null;
let gdlErro = "";
async function garantirGdl() {
	// 1º: o gallery-dl que vem junto no instalador
	if (PASTAS.gdlEmbutido && fs.existsSync(PASTAS.gdlEmbutido)) return PASTAS.gdlEmbutido;
	const p = PASTAS.gdl;
	if (!p) return "";
	const velho = fs.existsSync(p) && Date.now() - fs.statSync(p).mtimeMs > 10 * 864e5;
	if (fs.existsSync(p) && !velho) return p;
	const nome = process.platform === "win32" ? "gallery-dl.exe" : process.platform === "linux" ? "gallery-dl.bin" : "";
	if (!nome) return fs.existsSync(p) ? p : "";
	if (!gdlPromessa) {
		log("baixando o gallery-dl…");
		gdlPromessa = baixarArquivo("https://github.com/mikf/gallery-dl/releases/download/v1.30.10/" + nome, p)
			.then(() => { try { fs.chmodSync(p, 0o755); } catch {} return p; })
			.catch((e) => { gdlErro = String(e.message || e); log("gallery-dl falhou:", gdlErro); return fs.existsSync(p) ? p : ""; })
			.finally(() => { gdlPromessa = null; });
	}
	return gdlPromessa;
}

/* ---------------- entender o link ---------------- */
function tipoInstagram(url) {
	const partes = new URL(url).pathname.split("/").filter(Boolean);
	if (!partes.length) return null;
	const a = partes[0].toLowerCase();
	if (["p", "tv"].includes(a)) return { tipo: "post" };
	if (["reel", "reels"].includes(a) && partes.length >= 2) return { tipo: "reel" };
	if (a === "stories") {
		if (partes[1] === "highlights") return { tipo: "destaque" };
		if (partes.length >= 3) return { tipo: "story", user: partes[1] };
		if (partes.length >= 2) return { tipo: "stories", user: partes[1] };
	}
	if (partes.length >= 2 && ["p", "reel"].includes(partes[1])) return { tipo: "post" };
	if (!["explore", "accounts", "direct"].includes(a)) return { tipo: "perfil", user: partes[0] };
	return null;
}

function fonteAba(user, aba) {
	const u = encodeURIComponent(user);
	return {
		posts: { url: `https://www.instagram.com/${u}/posts/`, pr: "1-12" },
		reels: { url: `https://www.instagram.com/${u}/reels/`, pr: "1-12" },
		stories: { url: `https://www.instagram.com/stories/${u}/`, pr: "" },
		destaques: { url: `https://www.instagram.com/${u}/highlights/`, pr: "1-20" },
		avatar: { url: `https://www.instagram.com/${u}/avatar/`, pr: "" },
	}[aba];
}

async function infoInstagram(url, pr) {
	const gdl = await garantirGdl();
	if (!gdl) return { erro: "sem_gdl", detalhe: process.platform === "win32" || process.platform === "linux" ? "Não consegui baixar o gallery-dl (o programa que baixa fotos do Instagram). " + gdlErro : "Fotos, stories e destaques do Instagram ainda não funcionam neste sistema." };
	const a = ["-j", ...cookiesArgs("gdl"), ...(pr ? ["--post-range", pr] : []), url];
	const r = await rodar(gdl, a, 150);
	let dados = null;
	try { dados = JSON.parse(r.out); } catch {}
	if (!Array.isArray(dados)) return erroAmigavel(r.err + " " + r.out);
	const itens = [];
	let i = 0, autor = "", nome = "", legenda = "";
	for (const m of dados) {
		if (m[0] === -1) return erroAmigavel(m[1] && m[1].message);
		if (m[0] !== 3) continue;
		i++;
		const k = m[2] || {};
		const ext = String(k.extension || "").toLowerCase();
		const tipo = ["mp4", "webm", "mov"].includes(ext) ? "video" : ["mp3", "m4a", "aac"].includes(ext) ? "audio" : "foto";
		if (!autor) { autor = k.username || ""; nome = k.fullname || ""; }
		if (!legenda && k.description) legenda = k.description;
		itens.push({ i, tipo, thumb: k.display_url || m[1], w: k.width, h: k.height, grupo: k.highlight_title, post: k.post_shortcode, data: String(k.date || "") });
	}
	if (!i) {
		const e = erroAmigavel(r.err);
		if (e.erro === "falhou") e.erro = "vazio";
		return e;
	}
	return { ok: true, motor: "gdl", plataforma: "instagram", autor, nome, legenda, itens, fonte: { url, pr } };
}

function tam(f, dur) {
	if (f.filesize) return +f.filesize;
	if (f.filesize_approx) return +f.filesize_approx;
	if (f.tbr && dur) return f.tbr * 125 * dur;
	return 0;
}

async function infoVideo(url) {
	if (!BIN.ytDlpPath) return { erro: "falhou", detalhe: "O programa ainda está preparando o yt-dlp. Tente de novo em alguns segundos." };
	const t1 = "%(.{id,title,uploader,channel,uploader_id,thumbnail,duration,description,extractor_key,width,height})j";
	const t2 = "%(formats.:.{format_id,format_note,height,width,vcodec,acodec,filesize,filesize_approx,tbr})j";
	const r = await rodar(BIN.ytDlpPath, ["--no-warnings", "--playlist-items", "1:20", "-O", t1, "-O", t2, ...cookiesArgs("yt"), ...jsArgs(), "--", url], 120);
	const lista = [];
	for (let ln of r.out.split(/\r?\n/)) {
		ln = ln.trim();
		try {
			if (ln.startsWith("{")) lista.push({ ...JSON.parse(ln), formats: [] });
			else if (ln.startsWith("[") && lista.length) lista[lista.length - 1].formats = JSON.parse(ln) || [];
		} catch {}
	}
	if (!lista.length) return erroAmigavel(r.err);
	const base = lista[0];
	const itens = lista.length > 1 ? lista.map((e, n) => ({ i: n + 1, tipo: "video", thumb: e.thumbnail, titulo: e.title })) : [];
	const dur = +base.duration || 0;
	const fmts = base.formats || [];
	const audios = fmts.filter((f) => f.vcodec === "none" && f.acodec && f.acodec !== "none");
	const aTam = audios.reduce((m, f) => Math.max(m, tam(f, dur)), 0);
	const porAltura = {};
	let marca = false;
	for (const f of fmts) {
		if (!f.height || f.vcodec === "none") continue;
		if (String(f.format_id || "").startsWith("download") || /watermark/i.test(f.format_note || "")) { marca = true; continue; }
		let t = tam(f, dur);
		if (f.acodec === "none") t += aTam;
		if (!(f.height in porAltura) || porAltura[f.height] < t) porAltura[f.height] = t;
	}
	const alturas = Object.keys(porAltura).map(Number).filter((h) => h >= 144).sort((a, b) => b - a).map((h) => ({ h, mb: mb(porAltura[h]) }));
	return {
		ok: true, motor: "yt", plataforma: String(base.extractor_key || "").toLowerCase(),
		titulo: base.title, legenda: base.description,
		autor: base.uploader || base.channel || base.uploader_id,
		thumb: base.thumbnail, duracao: dur, largura: base.width, altura: base.height,
		alturas, marcaDagua: marca, audio: { mp3: mb(dur * 40000), m4a: mb(aTam) },
		itens, fonte: { url },
	};
}

async function pegaInfo(c) {
	const url = String(c.url || "").trim();
	if (!linkOk(url)) return { erro: "link" };
	const host = new URL(url).hostname.toLowerCase();
	if (/(^|\.)instagram\.com$/.test(host)) {
		const t = tipoInstagram(url);
		if (!t) return { erro: "link" };
		const aba = String(c.aba || "");
		let res;
		if (aba && aba !== "link") {
			const user = c.user || t.user;
			const f = user && fonteAba(String(user).replace(/^@/, ""), aba);
			if (!f) return { erro: "link" };
			res = await infoInstagram(f.url, f.pr);
		} else if (t.tipo === "perfil") {
			res = { ok: true, motor: "gdl", plataforma: "instagram", perfil: true, autor: t.user, itens: [] };
		} else {
			res = await infoInstagram(url, "");
			// sem gallery-dl (Mac): reels ainda funcionam pelo yt-dlp
			if (!res.ok && res.erro === "nao_suportado" && t.tipo === "reel") res = await infoVideo(url);
		}
		if (res.ok) { res.tipo = t.tipo; if (!res.autor && t.user) res.autor = t.user; }
		return res;
	}
	return infoVideo(url);
}

/* ---------------- baixar ---------------- */
async function iniciarDownload(c) {
	const url = String((c.fonte && c.fonte.url) || "");
	if (!linkOk(url)) return { erro: "link" };
	const ativos = [...TAREFAS.values()].filter((t) => !t.fim && !t.saiu).length;
	if (ativos >= 3) return { erro: "ocupado" };
	const plat = limpo(c.plataforma || "outros");
	const nome = limpo(`${c.autor || ""} ${c.rotulo || ""}`);
	const agora = new Date();
	const carimbo = agora.toISOString().slice(0, 10) + " " + agora.toTimeString().slice(0, 8).replace(/:/g, "");
	const dir = path.join(PASTAS.saida, plat, `${nome} ${carimbo}`);
	fs.mkdirSync(dir, { recursive: true });
	const modo = String(c.modo || "");
	const itens = Array.isArray(c.itens) ? c.itens.map((n) => parseInt(n, 10)).filter((n) => n > 0) : [];
	let exe, a;
	if (c.motor === "gdl") {
		exe = await garantirGdl();
		if (!exe) return { erro: "nao_suportado" };
		a = ["-D", dir, ...cookiesArgs("gdl"), ...(c.fonte.pr ? ["--post-range", String(c.fonte.pr)] : []), ...(itens.length ? ["--range", itens.join(",")] : []), url];
	} else {
		exe = BIN.ytDlpPath;
		if (!exe) return { erro: "falhou", detalhe: "yt-dlp ainda não está pronto" };
		a = ["--newline", "--no-warnings", "--no-mtime", "-P", dir, "-o", "%(uploader,channel,uploader_id,id)s - %(title).70B [%(id)s].%(ext)s", "--max-filesize", "4G", ...ffArgs(), ...jsArgs(), ...cookiesArgs("yt")];
		if (itens.length) a.push("--playlist-items", itens.join(","));
		if (modo === "mp3") a.push("-f", "ba/b", "-x", "--audio-format", "mp3", "--audio-quality", "0");
		else if (modo === "m4a") a.push("-f", "ba[ext=m4a]/ba/b", "-x", "--audio-format", "m4a");
		else if (modo === "capa") a.push("--skip-download", "--write-thumbnail", "--convert-thumbnails", "jpg");
		else {
			const h = parseInt(c.altura, 10) || 1080;
			const f = c.marca === "com" ? "download/b" : `bv*[height<=${h}][format_id!^=download]+ba/b[height<=${h}][format_id!^=download]/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
			a.push("-f", f, "--merge-output-format", "mp4");
		}
		a.push("--", url);
	}
	const id = crypto.randomBytes(4).toString("hex");
	const t = { id, dir, motor: c.motor, modo, total: Math.max(1, parseInt(c.total, 10) || 1), zip: !!c.zip, out: "", err: "", saiu: false, fim: null };
	const p = spawn(exe, a, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
	p.stdout.on("data", (d) => { t.out += d.toString("utf8"); if (t.out.length > 400000) t.out = t.out.slice(-200000); });
	p.stderr.on("data", (d) => { t.err += d.toString("utf8"); if (t.err.length > 100000) t.err = t.err.slice(-50000); });
	p.on("error", (e) => { t.err += String(e.message || e); t.saiu = true; });
	p.on("close", () => { t.saiu = true; });
	TAREFAS.set(id, t);
	log("baixando:", url);
	aoMudar();
	return { ok: true, id, pasta: dir };
}

function listarArquivos(dir) {
	const out = [];
	const andar = (d) => {
		for (const n of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
			const p = path.join(d, n.name);
			if (n.isDirectory()) andar(p);
			else if (!/\.(part|ytdl)$/i.test(n.name)) out.push(p);
		}
	};
	andar(dir);
	return out;
}

async function converterAudio(dir, modo) {
	const ff = BIN.ffmpegPath || "ffmpeg";
	const ext = modo === "m4a" ? "m4a" : "mp3";
	for (const v of listarArquivos(dir).filter((f) => /\.(mp4|webm|mov)$/i.test(f))) {
		const dest = v.replace(/\.[^.]+$/, "." + ext);
		const q = ext === "mp3" ? ["-vn", "-codec:a", "libmp3lame", "-q:a", "0"] : ["-vn", "-codec:a", "aac", "-b:a", "256k"];
		const r = await rodar(ff, ["-y", "-loglevel", "error", "-i", v, ...q, dest], 300);
		if (r.code === 0) fs.rmSync(v, { force: true });
	}
	for (const f of listarArquivos(dir).filter((f) => /\.(jpe?g|png|webp|heic)$/i.test(f))) fs.rmSync(f, { force: true });
}

/* zip simples (sem compressão: fotos e vídeos já são comprimidos) */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function criarZip(arquivos, base, destino) {
	const fd = fs.openSync(destino, "w");
	const centro = [];
	let pos = 0;
	for (const f of arquivos) {
		const dados = fs.readFileSync(f);
		if (dados.length > 0xfffffff0) continue;
		const nome = Buffer.from(path.relative(base, f).split(path.sep).join("/"), "utf8");
		const crc = crc32(dados);
		const h = Buffer.alloc(30);
		h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
		h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(dados.length, 18); h.writeUInt32LE(dados.length, 22);
		h.writeUInt16LE(nome.length, 26); h.writeUInt16LE(0, 28);
		fs.writeSync(fd, h); fs.writeSync(fd, nome); fs.writeSync(fd, dados);
		const c = Buffer.alloc(46);
		c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
		c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(dados.length, 20); c.writeUInt32LE(dados.length, 24);
		c.writeUInt16LE(nome.length, 28); c.writeUInt32LE(pos, 42);
		centro.push(Buffer.concat([c, nome]));
		pos += 30 + nome.length + dados.length;
	}
	const cd = Buffer.concat(centro);
	const fim = Buffer.alloc(22);
	fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(centro.length, 8); fim.writeUInt16LE(centro.length, 10);
	fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(pos, 16);
	fs.writeSync(fd, cd); fs.writeSync(fd, fim); fs.closeSync(fd);
}

async function status(id) {
	const t = TAREFAS.get(id);
	if (!t) return { erro: "tarefa" };
	if (t.fim) return t.fim;
	let pct = 0, etapa = "baixando";
	if (t.motor === "gdl") {
		const feitos = t.out.split(/\r?\n/).filter((l) => /\S/.test(l)).length;
		pct = Math.min(99, Math.round((100 * feitos) / t.total));
	} else {
		const ms = [...t.out.matchAll(/\[download\]\s+([\d.]+)%/g)];
		if (ms.length) pct = +ms[ms.length - 1][1];
		const it = [...t.out.matchAll(/Downloading item (\d+) of (\d+)/g)];
		if (it.length) { const g = it[it.length - 1]; pct = ((+g[1] - 1 + pct / 100) / +g[2]) * 100; }
		if (/\[(Merger|ExtractAudio|ThumbnailsConvertor|VideoConvertor)\]/.test(t.out)) etapa = "finalizando";
		pct = Math.min(99, Math.round(pct));
	}
	if (!t.saiu) return { ok: true, pronto: false, pct, etapa };
	if (t.fechando) return { ok: true, pronto: false, pct: 99, etapa: "finalizando" };
	t.fechando = true;
	try {
		let arquivos = listarArquivos(t.dir);
		if (!arquivos.length) {
			t.fim = erroAmigavel(t.err + " " + t.out);
			fs.rmSync(t.dir, { recursive: true, force: true });
			return t.fim;
		}
		if (t.motor === "gdl" && ["mp3", "m4a"].includes(t.modo)) await converterAudio(t.dir, t.modo);
		arquivos = listarArquivos(t.dir);
		let zip = null;
		if (t.zip && arquivos.length > 1) {
			zip = t.dir + ".zip";
			try { criarZip(arquivos, t.dir, zip); } catch (e) { log("zip falhou:", e.message); zip = null; }
		}
		const total = arquivos.reduce((s, f) => s + fs.statSync(f).size, 0);
		t.fim = { ok: true, pronto: true, pct: 100, arquivos: arquivos.length, mb: mb(total), pasta: t.dir, zip };
		log("pronto:", arquivos.length, "arquivo(s) em", t.dir);
		aoMudar();
		return t.fim;
	} catch (e) {
		t.fim = { erro: "falhou", detalhe: String(e.message || e) };
		return t.fim;
	}
}

/* ---------------- servidor ---------------- */
function responder(req, res, code, obj) {
	const orig = req.headers.origin;
	if (orig && ORIGENS.includes(orig)) {
		res.setHeader("Access-Control-Allow-Origin", orig);
		res.setHeader("Vary", "Origin");
		res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
		res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Puxa");
		res.setHeader("Access-Control-Allow-Private-Network", "true");
		res.setHeader("Access-Control-Max-Age", "600");
	}
	if (obj == null) { res.writeHead(code); return res.end(); }
	const b = Buffer.from(JSON.stringify(obj), "utf8");
	res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": b.length });
	res.end(b);
}

function corpo(req) {
	return new Promise((ok) => {
		let s = "";
		req.on("data", (d) => { s += d; if (s.length > 2e6) req.destroy(); });
		req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { ok({}); } });
	});
}

async function tratar(req, res, abrirPasta) {
	if (req.method === "OPTIONS") return responder(req, res, 204, null);
	const u0 = new URL(req.url, "http://localhost");
	// página "Fotos e Instagram" que o próprio programa abre
	if (req.method === "GET" && /^\/app\/?$/.test(u0.pathname)) {
		const host = String(req.headers.host || "");
		if (!/^(localhost|127\.0\.0\.1):47777$/.test(host)) return responder(req, res, 403, { erro: "origem" });
		try {
			const html = fs.readFileSync(path.join(__dirname, "..", "html", "fotos.html"));
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "frame-ancestors 'self' file:" });
			return res.end(html);
		} catch (e) { return responder(req, res, 404, { erro: "rota" }); }
	}
	if (req.method === "GET" && /^\/app\/img\/bolinhas\.jpg$/.test(u0.pathname)) {
		res.writeHead(200, { "Content-Type": "image/jpeg" });
		return res.end(fs.readFileSync(path.join(__dirname, "..", "assets", "images", "bolinhas.jpg")));
	}
	let orig = req.headers.origin;
	// o navegador não manda Origin num GET da mesma origem
	if (!orig && req.headers["sec-fetch-site"] === "same-origin" && /^(localhost|127\.0\.0\.1):47777$/.test(String(req.headers.host || ""))) orig = "http://" + req.headers.host;
	if (!orig || !ORIGENS.includes(orig) || req.headers["x-puxa"] !== "1") return responder(req, res, 403, { erro: "origem" });
	const u = new URL(req.url, "http://localhost");
	const rota = u.pathname.replace(/\/+$/, "");
	try {
		if (rota === "/ping") return responder(req, res, 200, { ok: true, versao: VERSAO, app: true, cookies: temCookies(), pasta: PASTAS.saida, ferramentas: !!BIN.ytDlpPath, gdl: !!(PASTAS.gdlEmbutido && fs.existsSync(PASTAS.gdlEmbutido)) || fs.existsSync(PASTAS.gdl) });
		if (rota === "/info") { const c = await corpo(req); log("lendo:", c.url, c.aba || ""); return responder(req, res, 200, await pegaInfo(c)); }
		if (rota === "/baixar") return responder(req, res, 200, await iniciarDownload(await corpo(req)));
		if (rota === "/status") return responder(req, res, 200, await status(u.searchParams.get("id")));
		if (rota === "/abrir") {
			const c = await corpo(req);
			const t = c.id && TAREFAS.get(c.id);
			abrirPasta(t ? t.dir : PASTAS.saida);
			return responder(req, res, 200, { ok: true });
		}
		if (rota === "/cookies") {
			const c = await corpo(req);
			if (c.apagar) { fs.rmSync(PASTAS.cookies, { force: true }); return responder(req, res, 200, { ok: true, cookies: false }); }
			const txt = String(c.texto || "");
			if (!/instagram\.com/.test(txt) || !/sessionid/.test(txt)) return responder(req, res, 200, { erro: "cookies_invalidos" });
			fs.writeFileSync(PASTAS.cookies, txt, { encoding: "utf8", mode: 0o600 });
			log("login do Instagram salvo");
			return responder(req, res, 200, { ok: true, cookies: true });
		}
		return responder(req, res, 404, { erro: "rota" });
	} catch (e) {
		log("erro:", e.message);
		return responder(req, res, 200, { erro: "falhou", detalhe: String(e.message || e) });
	}
}

/**
 * Liga o motor.
 * @param {{userDataPath:string, downloadsDir:string, abrirPasta:(p:string)=>void, aoMudar?:()=>void}} op
 */
function iniciar(op) {
	PASTAS.base = op.userDataPath;
	PASTAS.saida = path.join(op.downloadsDir || path.join(os.homedir(), "Downloads"), "Fig.Feed");
	PASTAS.cookies = path.join(op.userDataPath, "instagram-cookies.txt");
	PASTAS.gdl = path.join(op.userDataPath, process.platform === "win32" ? "gallery-dl.exe" : "gallery-dl");
	PASTAS.gdlEmbutido = path.join(__dirname, "..", "gdl", process.platform === "win32" ? "gallery-dl.exe" : "gallery-dl");
	if (op.aoMudar) aoMudar = op.aoMudar;
	try { fs.mkdirSync(PASTAS.saida, { recursive: true }); } catch {}
	for (const host of ["127.0.0.1", "::1"]) {
		const s = http.createServer((req, res) => tratar(req, res, op.abrirPasta));
		s.on("error", (e) => log(`não consegui abrir ${host}:${PORTA}:`, e.code || e.message));
		s.listen(PORTA, host, () => log(`ligado em ${host}:${PORTA}`));
		servidores.push(s);
	}
	// prepara o gallery-dl em segundo plano
	setTimeout(() => garantirGdl().catch(() => {}), 8000);
}

function definirBinarios(b) {
	BIN = { ...BIN, ...Object.fromEntries(Object.entries(b || {}).filter(([, v]) => typeof v === "string")) };
	log("binários:", BIN.ytDlpPath || "-", BIN.ffmpegPath || "-");
}

function parar() {
	for (const s of servidores) try { s.close(); } catch {}
	servidores = [];
}

function emAndamento() {
	return [...TAREFAS.values()].filter((t) => !t.fim).length;
}

module.exports = { iniciar, parar, definirBinarios, emAndamento, PORTA, _teste: { linkOk, tipoInstagram, erroAmigavel, criarZip } };
