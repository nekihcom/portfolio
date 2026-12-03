// note の無料記事を Notion のブログ DB にコピーする。
// 使い方: npm run sync:note [-- --dry-run]
// 必要な環境変数: NOTION_SYNC_TOKEN（書き込み用インテグレーション）、NOTION_DATA_SOURCE_ID
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, isFullPage, iteratePaginatedAPI } from '@notionhq/client';
import type {
	BlockObjectRequest,
	PageObjectResponse,
} from '@notionhq/client/build/src/api-endpoints';
import { markdownToBlocks } from '@tryfabric/martian';
import { XMLParser } from 'fast-xml-parser';
import { type HTMLElement, parse } from 'node-html-parser';
import TurndownService from 'turndown';

const RSS_URL = 'https://note.com/nekihcom/rss';

// Notion DB のプロパティ名。src/lib/notion/loader.ts の PROP と揃える
const PROP = {
	title: 'Title',
	slug: 'Slug',
	description: 'Description',
	publishedAt: 'PublishedAt',
	status: 'Status',
	noteKey: 'NoteKey',
	noteHash: 'NoteHash',
} as const;

const PUBLISHED = 'Published';

// 有料記事のページにだけある購入ボタンの文言
const PAID_MARKER = '購入手続きへ';

// note への負荷を避けるため、記事ページの取得の間に待つ時間
const FETCH_INTERVAL_MS = 1000;

// Notion API の制限: 1 回のブロック追加は 100 件まで、リッチテキスト 1 要素は 2000 文字まで
const APPEND_LIMIT = 100;
const RICH_TEXT_LIMIT = 2000;

interface NoteItem {
	key: string;
	title: string;
	link: string;
	publishedAt: string;
	description: string;
}

interface NoteArticle extends NoteItem {
	blocks: BlockObjectRequest[];
	hash: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url: string): Promise<string> {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`取得に失敗した (${res.status}): ${url}`);
	return res.text();
}

// RSS の description は本文冒頭の HTML と「続きをみる」リンクなので、タグを除いた要約文にする
function toDescription(html: string): string {
	// 改行や段落の区切りで文がくっつかないよう、先に空白へ置き換える
	const spaced = html.replace(/<br\s*\/?>|<\/(?:p|h\d|li)>/gi, ' ');
	const text = parse(spaced)
		.textContent.replace(/続きをみる\s*$/, '')
		.replace(/\s+/g, ' ')
		.trim();
	return text.slice(0, RICH_TEXT_LIMIT);
}

export async function fetchItems(): Promise<NoteItem[]> {
	const xml = await fetchText(RSS_URL);
	const rss = new XMLParser({ isArray: (name) => name === 'item' }).parse(xml);
	const items: Record<string, string>[] = rss.rss?.channel?.item ?? [];
	return items.map((item) => {
		const link = String(item.link);
		const key = new URL(link).pathname.split('/').pop() ?? '';
		if (!/^n[0-9a-f]+$/.test(key)) {
			throw new Error(`記事 URL から記事キーを取り出せない: ${link}`);
		}
		return {
			key,
			title: String(item.title).trim(),
			link,
			publishedAt: new Date(String(item.pubDate)).toISOString(),
			description: toDescription(String(item.description ?? '')),
		};
	});
}

// note 独自の figure（画像・埋め込み）を、Markdown 変換で崩れない形に置き換える。
// 埋め込みは URL だけの段落にし、Notion のブロックにしたあとでブックマークに変える
function normalizeBody(body: HTMLElement): Set<string> {
	// 目次は note のページ内リンク（#見出しID）の集まりで、Notion では使えず見出しとも重複するため除く
	for (const toc of body.querySelectorAll('details')) {
		if (toc.querySelector('[id^="toc_item_"]')) toc.remove();
	}
	// Notion は http(s) 以外のリンクを受け付けないため、それ以外のリンクは文字だけを残す
	for (const a of body.querySelectorAll('a')) {
		if (!/^https?:\/\//.test(a.getAttribute('href') ?? '')) {
			a.replaceWith(a.innerHTML);
		}
	}

	const embeds = new Set<string>();
	for (const figure of body.querySelectorAll('figure')) {
		const embedUrl = figure.getAttribute('data-src');
		if (embedUrl) {
			embeds.add(embedUrl);
			figure.replaceWith(`<p><a href="${embedUrl}">${embedUrl}</a></p>`);
			continue;
		}
		const img = figure.querySelector('img');
		if (img) {
			const src = img.getAttribute('src') ?? '';
			const caption = figure.querySelector('figcaption')?.textContent.trim();
			figure.replaceWith(
				`<p><img src="${src}" alt=""></p>${caption ? `<p>${caption}</p>` : ''}`,
			);
		}
	}
	return embeds;
}

function toBookmarks(
	blocks: BlockObjectRequest[],
	embeds: Set<string>,
): BlockObjectRequest[] {
	return blocks.map((block) => {
		if (block.type !== 'paragraph' || !('paragraph' in block)) return block;
		const texts = block.paragraph.rich_text;
		const url =
			texts.length === 1 && texts[0].type === 'text'
				? texts[0].text.link?.url
				: undefined;
		if (!url || !embeds.has(url)) return block;
		return { object: 'block', type: 'bookmark', bookmark: { url } };
	});
}

export async function fetchArticle(
	item: NoteItem,
): Promise<NoteArticle | null> {
	const html = await fetchText(item.link);
	const root = parse(html);

	if (root.querySelectorAll('span').some((s) => s.text.trim() === PAID_MARKER))
		return null;

	// note のページ構造が変わったときに、黙って空の記事を作らないよう失敗させる
	const body = root.querySelector('#note-body');
	if (!body) {
		throw new Error(`#note-body が見つからない: ${item.link}`);
	}

	const hash = createHash('sha256')
		.update(`${item.title}\n${body.innerHTML}`)
		.digest('hex');

	const embeds = normalizeBody(body);
	const turndown = new TurndownService({
		headingStyle: 'atx',
		codeBlockStyle: 'fenced',
		bulletListMarker: '-',
	});
	// martian は Markdown の強制改行（行末スペース 2 つ）を捨てるため、ただの改行にして段落内の改行を残す
	turndown.addRule('lineBreak', { filter: 'br', replacement: () => '\n' });
	const markdown = turndown.turndown(body.innerHTML);
	const blocks = toBookmarks(
		markdownToBlocks(markdown) as BlockObjectRequest[],
		embeds,
	);

	return { ...item, blocks, hash };
}

function richText(content: string) {
	return [{ type: 'text' as const, text: { content } }];
}

function textOf(page: PageObjectResponse, name: string): string {
	const prop = page.properties[name];
	if (prop?.type === 'rich_text')
		return prop.rich_text.map((t) => t.plain_text).join('');
	return '';
}

// note 由来で上書きしてよいプロパティだけを返す。Category・Slug・Status は持ち主が Notion で変えうるので含めない。
// Description も Notion で手で直すので含めず、新規作成のときだけ入れる
function syncedProperties(article: NoteArticle) {
	return {
		[PROP.title]: { title: richText(article.title) },
		[PROP.publishedAt]: { date: { start: article.publishedAt } },
		[PROP.noteHash]: { rich_text: richText(article.hash) },
	};
}

async function appendBlocks(
	notion: Client,
	pageId: string,
	blocks: BlockObjectRequest[],
) {
	for (let i = 0; i < blocks.length; i += APPEND_LIMIT) {
		await notion.blocks.children.append({
			block_id: pageId,
			children: blocks.slice(i, i + APPEND_LIMIT),
		});
	}
}

async function findPage(
	notion: Client,
	dataSourceId: string,
	key: string,
): Promise<PageObjectResponse | undefined> {
	const res = await notion.dataSources.query({
		data_source_id: dataSourceId,
		filter: { property: PROP.noteKey, rich_text: { equals: key } },
	});
	const pages = res.results.filter(isFullPage);
	if (pages.length > 1) {
		throw new Error(`NoteKey が重複したページがある: ${key}`);
	}
	return pages[0];
}

async function createPage(
	notion: Client,
	dataSourceId: string,
	article: NoteArticle,
) {
	// 本文の追加で失敗したとき、次回の実行で上書きし直されるよう NoteHash は空で作り、最後に入れる
	const page = await notion.pages.create({
		parent: { type: 'data_source_id', data_source_id: dataSourceId },
		properties: {
			...syncedProperties(article),
			[PROP.description]: { rich_text: richText(article.description) },
			[PROP.noteHash]: { rich_text: [] },
			[PROP.slug]: { rich_text: richText(article.key) },
			[PROP.status]: { status: { name: PUBLISHED } },
			[PROP.noteKey]: { rich_text: richText(article.key) },
		},
	});
	await appendBlocks(notion, page.id, article.blocks);
	await notion.pages.update({
		page_id: page.id,
		properties: { [PROP.noteHash]: { rich_text: richText(article.hash) } },
	});
}

async function updatePage(
	notion: Client,
	pageId: string,
	article: NoteArticle,
) {
	// 途中で失敗しても次回に再実行されるよう、NoteHash は本文を入れ替えたあとに更新する
	const children = [];
	for await (const block of iteratePaginatedAPI(notion.blocks.children.list, {
		block_id: pageId,
	})) {
		children.push(block.id);
	}
	for (const id of children) await notion.blocks.delete({ block_id: id });
	await appendBlocks(notion, pageId, article.blocks);
	await notion.pages.update({
		page_id: pageId,
		properties: syncedProperties(article),
	});
}

async function main() {
	const dryRun = process.argv.includes('--dry-run');

	try {
		process.loadEnvFile('.env');
	} catch {
		// CI では Secrets が process.env に直接入る
	}
	// Secrets に紛れ込んだ前後の改行・空白で Notion に弾かれないよう trim する
	const env = (name: string) => process.env[name]?.trim();
	// dry-run は書き込まないので、書き込み用トークンがなければビルド用の読み取りトークンで代用する
	const token =
		env('NOTION_SYNC_TOKEN') || (dryRun ? env('NOTION_TOKEN') : undefined);
	const dataSourceId = env('NOTION_DATA_SOURCE_ID');
	if (!token || !dataSourceId) {
		throw new Error('NOTION_SYNC_TOKEN / NOTION_DATA_SOURCE_ID が未設定');
	}
	const notion = new Client({ auth: token });

	const items = await fetchItems();
	console.log(`RSS から ${items.length} 件の記事を取得した`);

	const counts = { created: 0, updated: 0, unchanged: 0, paid: 0 };
	for (const [i, item] of items.entries()) {
		if (i > 0) await sleep(FETCH_INTERVAL_MS);

		const article = await fetchArticle(item);
		if (!article) {
			counts.paid++;
			console.log(`[skip:有料] ${item.key} ${item.title}`);
			continue;
		}

		const page = await findPage(notion, dataSourceId, article.key);
		if (!page) {
			counts.created++;
			console.log(`[create] ${article.key} ${article.title}`);
			if (!dryRun) await createPage(notion, dataSourceId, article);
		} else if (textOf(page, PROP.noteHash) !== article.hash) {
			counts.updated++;
			console.log(`[update] ${article.key} ${article.title}`);
			if (!dryRun) await updatePage(notion, page.id, article);
		} else {
			counts.unchanged++;
			console.log(`[unchanged] ${article.key} ${article.title}`);
		}
	}

	console.log(
		`${dryRun ? '(dry-run) ' : ''}作成 ${counts.created} / 更新 ${counts.updated} / 変更なし ${counts.unchanged} / 有料のため除外 ${counts.paid}`,
	);

	// GitHub Actions では後続のステップが変更の有無を見て Deploy を起動する
	const outputPath = process.env.GITHUB_OUTPUT;
	if (outputPath) {
		// dry-run は Notion に書き込んでいないので、デプロイし直す必要はない
		const changed = !dryRun && counts.created + counts.updated > 0;
		appendFileSync(
			outputPath,
			`changed=${changed}\ncreated=${counts.created}\nupdated=${counts.updated}\n`,
		);
	}
}

// 変換処理を単体で試せるよう、直接実行されたときだけ同期する
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
