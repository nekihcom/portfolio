import { defineCollection, reference, z } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { notionLoader } from './lib/notion/loader';

const profile = defineCollection({
	loader: file('src/data/profile.yaml'),
	schema: z.object({
		name: z.string(),
		role: z.string(),
		position: z.string(),
		since: z.string(),
		bio: z.string(),
		contact: z.object({
			availability: z.string(),
			note: z.string().nullish(),
			buttonLabel: z.string(),
			buttonNote: z.string().nullish(),
			email: z.string(),
		}),
		seo: z.object({
			description: z.string(),
			locale: z.string(),
		}),
	}),
});

const services = defineCollection({
	loader: file('src/data/services.yaml'),
	schema: z.object({
		order: z.number(),
		title: z.string(),
		description: z.string(),
	}),
});

const career = defineCollection({
	loader: file('src/data/career.yaml'),
	schema: z.object({
		order: z.number(),
		period: z.string(),
		// 項目名だけを残して空にすると null になるため、省略と同じ扱いにする
		role: z.string().nullish(),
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
		role: z.string().optional(),
		scale: z.string().optional(),
		stack: z.array(z.string()).optional(),
	}),
});

const skills = defineCollection({
	loader: file('src/data/skills.yaml'),
	schema: z.object({
		order: z.number(),
		items: z.array(z.string()),
	}),
});

const works = defineCollection({
	loader: file('src/data/works.yaml'),
	schema: z.object({
		order: z.number(),
		result: z.string(),
		name: z.string(),
		role: z.string(),
		stack: z.array(z.string()),
		note: z.string().nullish(),
	}),
});

const socialLinks = defineCollection({
	loader: file('src/data/social.yaml'),
	schema: z.object({
		order: z.number(),
		label: z.string(),
		icon: z.enum(['github', 'x']),
		href: z.string(),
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

// トップに載せる記事。id は Notion の Slug
const featuredPosts = defineCollection({
	loader: file('src/data/featured-posts.yaml'),
	schema: z.object({
		order: z.number(),
	}),
});

export const collections = {
	profile,
	services,
	career,
	projects,
	skills,
	works,
	socialLinks,
	blog,
	categories,
	featuredPosts,
};
