import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Client } from '@notionhq/client';
import { NotionToMarkdown } from 'notion-to-md';
import { withLineBreaks } from './line-breaks.ts';

type FakeBlock = {
	type: string;
	text: string;
	children?: FakeBlock[];
	checked?: boolean;
};

const richText = (content: string) => [
	{
		type: 'text',
		text: { content, link: null },
		annotations: {
			bold: false,
			italic: false,
			strikethrough: false,
			underline: false,
			code: false,
			color: 'default',
		},
		plain_text: content,
		href: null,
	},
];

// notion-to-md が使う blocks.children.list だけを持つ偽の Notion クライアント
function fakeClient(page: FakeBlock[]): Client {
	const children = new Map<string, FakeBlock[]>([['page', page]]);
	let nextId = 0;
	const toResponse = (blocks: FakeBlock[]) =>
		blocks.map((b) => {
			const id = `block-${nextId++}`;
			if (b.children) children.set(id, b.children);
			return {
				object: 'block',
				id,
				type: b.type,
				has_children: Boolean(b.children),
				[b.type]: {
					rich_text: richText(b.text),
					color: 'default',
					...(b.type === 'to_do' ? { checked: b.checked ?? false } : {}),
				},
			};
		});
	return {
		blocks: {
			children: {
				list: async ({ block_id }: { block_id: string }) => ({
					object: 'list',
					results: toResponse(children.get(block_id) ?? []),
					has_more: false,
					next_cursor: null,
				}),
			},
		},
	} as unknown as Client;
}

async function convert(page: FakeBlock[]): Promise<string> {
	const n2m = new NotionToMarkdown({
		notionClient: withLineBreaks(fakeClient(page)),
	});
	return n2m.toMarkdownString(await n2m.pageToMarkdown('page')).parent ?? '';
}

test('トグルの summary と中身が出力される', async () => {
	const md = await convert([
		{
			type: 'toggle',
			text: 'トグルの見出し',
			children: [{ type: 'paragraph', text: 'トグルの中身' }],
		},
	]);
	assert.match(md, /<summary>トグルの見出し<\/summary>/);
	assert.match(md, /トグルの中身/);
});

test('入れ子の箇条書きで子の項目が出力される', async () => {
	const md = await convert([
		{
			type: 'bulleted_list_item',
			text: '親の項目',
			children: [{ type: 'bulleted_list_item', text: '子の項目' }],
		},
	]);
	assert.match(md, /^- 親の項目\n\s+- 子の項目$/m);
});

test('入れ子の番号付きリストで子の項目が出力される', async () => {
	const md = await convert([
		{
			type: 'numbered_list_item',
			text: '親の項目',
			children: [{ type: 'numbered_list_item', text: '子の項目' }],
		},
	]);
	assert.match(md, /^1\. 親の項目\n\s+1\. 子の項目$/m);
});

test('子ブロックを持つ段落と ToDo で子が出力される', async () => {
	const md = await convert([
		{
			type: 'paragraph',
			text: '親の段落',
			children: [{ type: 'paragraph', text: '段落の子' }],
		},
		{
			type: 'to_do',
			text: '親の ToDo',
			children: [{ type: 'to_do', text: 'ToDo の子', checked: true }],
		},
	]);
	assert.match(md, /親の段落/);
	assert.match(md, /段落の子/);
	assert.match(md, /- \[ \] 親の ToDo/);
	assert.match(md, /- \[x\] ToDo の子/);
});

test('ブロック内の改行が行末スペース 2 つの改行になる', async () => {
	const md = await convert([
		{ type: 'paragraph', text: '1 行目\n2 行目' },
		{
			type: 'bulleted_list_item',
			text: '親 1 行目 \n親 2 行目',
			children: [{ type: 'bulleted_list_item', text: '子 1 行目\n子 2 行目' }],
		},
	]);
	assert.match(md, /1 行目 {2}\n2 行目/);
	assert.match(md, /親 1 行目 {2}\n\s*親 2 行目/);
	assert.match(md, /子 1 行目 {2}\n\s*子 2 行目/);
});
