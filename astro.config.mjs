// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import { SITE_URL } from './src/lib/link.ts';
import { externalLinksPlugin } from './src/lib/markdown.ts';

// /career は未記入の箇所があるため公開しない（pages の中で _ から始まる場所はビルドされない）。
// 記入中に見た目を確かめられるよう、開発サーバーでだけ表示する。
// 公開するときは src/pages/_career を src/pages/career に戻し、この設定を消す
/** @type {import('astro').AstroIntegration} */
const careerPreview = {
	name: 'career-preview',
	hooks: {
		'astro:config:setup': ({ command, injectRoute }) => {
			if (command !== 'dev') return;
			injectRoute({
				pattern: '/career',
				entrypoint: './src/pages/_career/index.astro',
			});
		},
	},
};

// https://astro.build/config
export default defineConfig({
	site: SITE_URL,
	integrations: [sitemap(), careerPreview],
	markdown: {
		processor: satteri({ hastPlugins: [externalLinksPlugin] }),
	},
});
