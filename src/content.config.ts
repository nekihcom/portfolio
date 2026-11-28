import { defineCollection, reference, z } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { icons, type IconName } from './data/icons';
import { notionLoader } from './lib/notion/loader';

const iconNames = Object.keys(icons) as [IconName, ...IconName[]];

const profile = defineCollection({
	loader: file('src/data/profile.yaml'),
	schema: z.object({
		name: z.string(),
		role: z.string(),
		location: z.string(),
		birthday: z.string(),
		summary: z.string().max(150),
		seo: z.object({
			description: z.string(),
			locale: z.string(),
		}),
	}),
});

const career = defineCollection({
	loader: file('src/data/career.yaml'),
	schema: z.object({
		order: z.number(),
		period: z.string(),
		role: z.string(),
		org: z.string(),
	}),
});

// 本文は型を決めずに Markdown で自由に書く。career には career.yaml の id を書く
const projects = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/projects' }),
	schema: z.object({
		career: reference('career'),
		order: z.number(),
		title: z.string(),
		summary: z.string(),
		period: z.string().optional(),
		stack: z.array(z.string()).optional(),
	}),
});

const skills = defineCollection({
	loader: file('src/data/skills.yaml'),
	schema: z.object({
		order: z.number(),
		label: z.string(),
		items: z.array(z.string()),
	}),
});

const works = defineCollection({
	loader: file('src/data/works.yaml'),
	schema: ({ image }) =>
		z.object({
			order: z.number(),
			title: z.string(),
			description: z.string(),
			image: image(),
			alt: z.string(),
		}),
});

const socialLinks = defineCollection({
	loader: file('src/data/social.yaml'),
	schema: z.object({
		id: z.string(),
		order: z.number(),
		label: z.string(),
		href: z.string(),
		icon: z.enum(iconNames),
	}),
});

const blog = defineCollection({
	loader: notionLoader(),
	schema: z.object({
		title: z.string(),
		category: z.string().optional(),
		description: z.string(),
		publishedAt: z.coerce.date(),
		updatedAt: z.coerce.date(),
	}),
});

// URL には Notion の選択肢名（id）を使い、表示名はここで管理する
const categories = defineCollection({
	loader: file('src/data/categories.yaml'),
	schema: z.object({
		order: z.number(),
		label: z.string(),
	}),
});

export const collections = {
	profile,
	career,
	projects,
	skills,
	works,
	socialLinks,
	blog,
	categories,
};
