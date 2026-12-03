import type { Client } from '@notionhq/client';
import type { RichTextItemResponse } from '@notionhq/client/build/src/api-endpoints';

// ブロック内で改行できる、テキストを本文に持つブロック。引用（quote）は notion-to-md が改行を処理する
const LINE_BREAK_BLOCKS = new Set([
	'paragraph',
	'bulleted_list_item',
	'numbered_list_item',
	'to_do',
	'toggle',
]);

type BlockList = Awaited<ReturnType<Client['blocks']['children']['list']>>;

function convertLineBreaks(block: BlockList['results'][number]): void {
	if (!('type' in block) || !LINE_BREAK_BLOCKS.has(block.type)) return;
	const content = (block as unknown as Record<string, unknown>)[block.type] as
		{ rich_text?: RichTextItemResponse[] } | undefined;
	for (const text of content?.rich_text ?? []) {
		text.plain_text = text.plain_text.replace(/ *\n/g, '  \n');
	}
}

// Markdown では単独の改行が空白扱いになるため、Notion のブロック内改行を行末スペース 2 つの改行にする。
// notion-to-md のカスタム変換で行うと、登録したブロックの子ブロックが解析されなくなる（#46）ため、
// ブロック取得の応答を書き換え、変換自体は notion-to-md の既定処理に任せる
export function withLineBreaks(notion: Client): Client {
	const list: Client['blocks']['children']['list'] = async (args) => {
		const response = await notion.blocks.children.list(args);
		for (const block of response.results) convertLineBreaks(block);
		return response;
	};
	const blocks = Object.create(notion.blocks) as Client['blocks'];
	blocks.children = Object.assign(Object.create(notion.blocks.children), {
		list,
	});
	const client = Object.create(notion) as Client;
	Object.defineProperty(client, 'blocks', { value: blocks });
	return client;
}
