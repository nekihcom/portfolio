import type { Loader } from 'astro/loaders';
import { type Client, isFullPage, iteratePaginatedAPI } from '@notionhq/client';
import type {
	PageObjectResponse,
	RichTextItemResponse,
} from '@notionhq/client/build/src/api-endpoints';
import { NotionToMarkdown } from 'notion-to-md';
import { createNotionClient, readNotionEnv } from './client';
import { escapeHtml, fetchLinkPreview, richTextToHtml } from './html';
import { createImageSaver } from './images';

// Notion DB のプロパティ名。DB 側で名前を変えた場合はここだけを直す
const PROP = {
	title: 'Title',
	slug: 'Slug',
	category: 'Category',
	description: 'Description',
	publishedAt: 'PublishedAt',
	status: 'Status',
} as const;

const PUBLISHED = 'Published';

// URL に使うため、大文字・記号・日本語を許すと表記揺れや URL エンコードの問題が出る
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Notion のコード言語名のうち Shiki が解釈できないものだけを読み替える
const CODE_LANG: Record<string, string> = {
	'plain text': 'plaintext',
	'c++': 'cpp',
	'c#': 'csharp',
	'f#': 'fsharp',
	'objective-c': 'objc',
	'vb.net': 'vb',
	'java/c/c++/c#': 'java',
};

// ブロック内で改行できる、テキストを本文に持つブロック。引用（quote）は notion-to-md が改行を処理する
const LINE_BREAK_BLOCKS = [
	'paragraph',
	'bulleted_list_item',
	'numbered_list_item',
	'to_do',
	'toggle',
] as const;

type TextBlock = { rich_text: RichTextItemResponse[] };

type Property = PageObjectResponse['properties'][string];

function plainText(prop: Property | undefined): string {
	if (prop?.type === 'title')
		return prop.title.map((t) => t.plain_text).join('');
	if (prop?.type === 'rich_text')
		return prop.rich_text.map((t) => t.plain_text).join('');
	return '';
}

function readPost(page: PageObjectResponse) {
	const p = page.properties;
	const category = p[PROP.category];
	const publishedAt = p[PROP.publishedAt];
	const post = {
		title: plainText(p[PROP.title]).trim(),
		slug: plainText(p[PROP.slug]).trim(),
		// note から同期した記事は Category が未設定のまま公開されるため、任意項目として扱う
		category:
			category?.type === 'select'
				? category.select?.name || undefined
				: undefined,
		description: plainText(p[PROP.description]).trim(),
		publishedAt:
			publishedAt?.type === 'date' ? publishedAt.date?.start : undefined,
		updatedAt: page.last_edited_time,
	};

	// 公開記事の必須項目欠落は、壊れたページを本番に出すより失敗させて気付かせる方を選ぶ
	const missing = (
		[
			[PROP.title, post.title],
			[PROP.slug, post.slug],
			[PROP.publishedAt, post.publishedAt],
		] as const
	)
		.filter(([, v]) => !v)
		.map(([k]) => k);
	if (missing.length > 0) {
		throw new Error(
			`Notion 記事の必須項目が未入力: ${missing.join(', ')} (${page.url})`,
		);
	}
	if (!SLUG_PATTERN.test(post.slug)) {
		throw new Error(
			`Slug は英小文字・数字・ハイフンのみ使用できる: "${post.slug}" (${page.url})`,
		);
	}
	return post;
}

function createMarkdownConverter(notion: Client, publicDir: URL) {
	const n2m = new NotionToMarkdown({ notionClient: notion });
	const saveImage = createImageSaver(publicDir);

	n2m.setCustomTransformer('image', async (block) => {
		if (!('image' in block)) return false;
		const { image } = block;
		const alt = image.caption
			.map((t) => t.plain_text)
			.join('')
			.replace(/[[\]]/g, '');
		// Notion にアップロードされた画像の URL は約 1 時間で失効するため、自サイトに保存して配信する
		const src =
			image.type === 'file'
				? await saveImage(image.file.url)
				: image.external.url;
		return `![${alt}](${src})`;
	});

	n2m.setCustomTransformer('code', async (block) => {
		if (!('code' in block)) return false;
		const { code } = block;
		const lang = CODE_LANG[code.language] ?? code.language;
		const body = code.rich_text.map((t) => t.plain_text).join('');
		return `\`\`\`${lang}\n${body}\n\`\`\``;
	});

	// Markdown では単独の改行が空白扱いになるため、Notion のブロック内改行を行末スペース 2 つの改行にする。
	// 変換後は false を返し、書式や見出しの処理は notion-to-md の既定処理に任せる
	for (const type of LINE_BREAK_BLOCKS) {
		n2m.setCustomTransformer(type, async (block) => {
			if (!(type in block)) return false;
			const { rich_text } = (
				block as unknown as Record<typeof type, TextBlock>
			)[type];
			for (const text of rich_text) {
				text.plain_text = text.plain_text.replace(/ *\n/g, '  \n');
			}
			return false;
		});
	}

	// notion-to-md は「bookmark」という文字のテキストリンクにするため、Notion と同じリンクカードを組み立てる
	n2m.setCustomTransformer('bookmark', async (block) => {
		if (!('bookmark' in block)) return false;
		const { url, caption } = block.bookmark;
		const preview = await fetchLinkPreview(url);
		const title = escapeHtml(preview.title || url);
		const description = preview.description
			? `<span class="bookmark__description">${escapeHtml(preview.description)}</span>`
			: '';
		const icon = preview.icon
			? `<img class="bookmark__icon" src="${escapeHtml(preview.icon)}" alt="" width="16" height="16" loading="lazy">`
			: '';
		const image = preview.image
			? `<span class="bookmark__image"><img src="${escapeHtml(preview.image)}" alt="" loading="lazy"></span>`
			: '';
		const figcaption =
			caption.length > 0
				? `<figcaption class="bookmark__caption">${richTextToHtml(caption)}</figcaption>`
				: '';
		return [
			'<figure class="bookmark">',
			`<a class="bookmark__link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">`,
			'<span class="bookmark__text">',
			`<span class="bookmark__title">${title}</span>`,
			description,
			`<span class="bookmark__url">${icon}<span>${escapeHtml(url)}</span></span>`,
			'</span>',
			image,
			'</a>',
			figcaption,
			'</figure>',
		].join('');
	});

	// notion-to-md は Markdown の表にするため、1 行目が常に見出しになり、行の順序も保証されない。
	// Notion の列見出し・行見出しの設定を反映できるよう HTML で出力する
	n2m.setCustomTransformer('table', async (block) => {
		if (!('table' in block)) return false;
		const { has_column_header, has_row_header } = block.table;
		const rows: string[][] = [];
		for await (const row of iteratePaginatedAPI(notion.blocks.children.list, {
			block_id: block.id,
		})) {
			if ('table_row' in row)
				rows.push(row.table_row.cells.map(richTextToHtml));
		}

		const toRow = (cells: string[], header: boolean) =>
			`<tr>${cells
				.map((cell, i) => {
					if (header) return `<th scope="col">${cell}</th>`;
					if (has_row_header && i === 0) return `<th scope="row">${cell}</th>`;
					return `<td>${cell}</td>`;
				})
				.join('')}</tr>`;
		const head = has_column_header ? rows.slice(0, 1) : [];
		const body = has_column_header ? rows.slice(1) : rows;
		return [
			'<div class="table-scroll"><table>',
			head.length > 0 ? `<thead>${toRow(head[0], true)}</thead>` : '',
			`<tbody>${body.map((cells) => toRow(cells, false)).join('')}</tbody>`,
			'</table></div>',
		].join('');
	});

	return async (pageId: string) =>
		n2m.toMarkdownString(await n2m.pageToMarkdown(pageId)).parent ?? '';
}

export function notionLoader(): Loader {
	return {
		name: 'notion-blog-loader',
		load: async ({
			store,
			logger,
			config,
			parseData,
			renderMarkdown,
			generateDigest,
		}) => {
			const env = readNotionEnv(config.root);

			if (!env.token || !env.dataSourceId) {
				// 本番で記事が全消えしたサイトを公開しないよう、デプロイ時だけは失敗させる
				if (env.required) {
					throw new Error(
						'NOTION_TOKEN / NOTION_DATA_SOURCE_ID が未設定のためブログ記事を取得できない',
					);
				}
				logger.warn(
					'NOTION_TOKEN / NOTION_DATA_SOURCE_ID が未設定のため、ブログ記事 0 件でビルドする',
				);
				store.clear();
				return;
			}

			const notion = createNotionClient(env.token);
			const toMarkdown = createMarkdownConverter(notion, config.publicDir);
			const seen = new Set<string>();

			const pages = iteratePaginatedAPI(notion.dataSources.query, {
				data_source_id: env.dataSourceId,
				filter: { property: PROP.status, status: { equals: PUBLISHED } },
			});

			for await (const page of pages) {
				if (!isFullPage(page)) continue;

				const { slug, ...post } = readPost(page);
				if (seen.has(slug)) {
					throw new Error(`Slug が重複している: "${slug}" (${page.url})`);
				}
				seen.add(slug);

				// 本文の再取得は Notion API の呼び出し回数が多いため、未編集の記事は前回の結果を使い回す
				const digest = generateDigest(`${page.id}:${page.last_edited_time}`);
				if (store.get(slug)?.digest === digest) continue;

				const markdown = await toMarkdown(page.id);
				const data = await parseData({ id: slug, data: post });
				store.set({
					id: slug,
					data,
					digest,
					rendered: await renderMarkdown(markdown),
				});
			}

			// 非公開に戻された・削除された記事を残さない
			for (const id of store.keys()) {
				if (!seen.has(id)) store.delete(id);
			}

			logger.info(`Notion からブログ記事を ${seen.size} 件取得した`);
		},
	};
}
