# DESIGN.md

本ドキュメントは、現在の実装内容を分析し設計として整理したものである。実装への追従が必要な生きたドキュメントであり、構造を変更した場合は本ファイルも更新すること。

## 1. 概要

個人ポートフォリオサイト。プロフィール・できること・実績・経歴・技術スタック・ブログ・連絡先を表示する静的サイトであり、Astroで静的生成しCloudflare Workers（Static Assets）にデプロイする構成である。ブログ記事はNotionで執筆し、ビルド時に取得する。

| 項目           | 内容                                                                 |
| -------------- | -------------------------------------------------------------------- |
| フレームワーク | Astro 7（`output` 未指定のため静的サイト生成）                       |
| 言語           | TypeScript / Astroコンポーネント / SCSS                              |
| ホスティング   | Cloudflare Workers（`wrangler.jsonc` の `assets.directory: ./dist`） |
| ドメイン       | `www.mchkn.com`（カスタムドメインルーティング）                      |
| CI/CD          | GitHub Actions（`main` push・毎日定期・手動実行で `npm run deploy`） |
| サイトマップ   | `@astrojs/sitemap` インテグレーション                                |
| ブログ記事     | Notion データソース（`@notionhq/client` + `notion-to-md`）           |

## 2. ディレクトリ構成

```
repo/
├── astro.config.mjs        # site URL・sitemapインテグレーション
├── wrangler.jsonc           # Cloudflare Workers デプロイ設定
├── src/
│   ├── content.config.ts    # Content Collections定義（データ層のスキーマ）
│   ├── data/                # YAMLデータソース + アイコン定義
│   ├── content/projects/    # 経歴の詳細ページに載せるプロジェクト（1件1ファイルの Markdown）
│   ├── assets/images/       # ビルド時最適化される画像
│   ├── components/
│   │   ├── atoms/           # 最小単位のUI部品
│   │   ├── molecules/       # atomsを組み合わせた部品
│   │   └── organisms/       # ページを構成するセクション単位
│   ├── layouts/Layout.astro # HTML shell + SEO meta出力
│   ├── lib/
│   │   ├── seo.ts           # SEOメタ情報の生成ロジック
│   │   ├── blog.ts          # ページ向けの記事・カテゴリ取得ヘルパー
│   │   └── notion/          # Notion 連携（環境変数・ローダー・画像保存）
│   ├── pages/
│   │   ├── index.astro      # トップページ
│   │   ├── _career/         # 経歴の詳細ページ（未公開。開発サーバーでだけ表示）
│   │   └── blog/            # ブログ一覧・記事詳細・カテゴリ別一覧
│   └── styles/              # SCSS（変数・mixin・コンポーネント別partial）
├── public/notion-images/    # ビルド時にNotionから保存する画像（git管理外）
└── .github/workflows/       # ci.yml（PR検証）/ deploy.yml（デプロイ）
```

## 3. アーキテクチャ

### 3.1 レンダリングモデル

- Astroのデフォルト（SSG）で全ページをビルド時に静的HTML化する。クライアントサイドJSは、トップの表示の動きとヘッダーの出し入れ（`scripts/top-motion.ts`）と、`.reveal` を付けた要素のスクロール連動モーション（`scripts/reveal.ts`）だけで、hydrationディレクティブは使っていない。
- 各ページは `Layout` の中に `organisms` を並べる構成。ヘッダー・連絡先・フッターは `Layout` が全ページに出す。トップだけは、`key-visual` スロットでキービジュアルをヘッダーの前に置く。`<main>` には、ヘッダーの「本文へ移動」の移動先として `id="main"` を付ける。

| ルート                      | ファイル                               | 内容                                                                     |
| --------------------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| `/`                         | `pages/index.astro`                    | トップページ                                                             |
| `/career`                   | `pages/_career/index.astro`            | 経歴の詳細。経歴を新しい順に並べ、各経歴のプロジェクトを開閉式で表示する |
| `/blog`                     | `pages/blog/index.astro`               | 全記事一覧（公開日の降順）                                               |
| `/blog/[slug]`              | `pages/blog/[slug].astro`              | 記事詳細。`slug` は Notion の Slug プロパティ                            |
| `/blog/category/[category]` | `pages/blog/category/[category].astro` | カテゴリ別一覧。`categories.yaml` の定義ごとに生成する                   |

```
Layout.astro (HTML shell, <head> SEOタグ、「本文へ移動」)
├── Hero            キービジュアル（key-visual スロット。トップだけ）
├── SiteHeader      メインメニュー
├── main#main.page  index.astro の中身
│   ├── Profile     (id="profile")
│   ├── Services    (id="services") できること
│   ├── Work        (id="works")    主な実績
│   ├── Career      (id="career")   経歴（/career への導線は現在は非表示）
│   ├── Skills      (id="skills")   技術スタック
│   └── Blog        (id="blog")     おすすめ記事 + 一覧への導線 ※現在は非表示
├── Connect         (id="contact")  副業・業務委託
└── SiteFooter
```

トップの各セクションと連絡先は `.topic`（最大1120px。左に見出し、右に内容。幅52rem以下では1列）で作る。`/career` は `main.page` の中に `.section`（最大720px）を並べる。ブログ系ページは `main.wrap.wrap--wide`（最大 `$article-width` = 680px）を使う。

トップから配下のページ（`/career` とブログ系ページ）への導線は、すべて一時的に外している。ヘッダーの「経歴」はトップ内の `#career` に移動する。ブログ系ページは生成しており、URL を直接開けば表示できる。`/career` は未記入の箇所があるため公開せず、`pages/_career/` に置いて開発サーバーでだけ表示する（`astro.config.mjs` の `careerPreview`）。戻すときは `SiteHeader.astro`・`Career.astro`・`pages/index.astro` のコメントに従う。

`/career` は、プロジェクトのある経歴だけを出す。プロジェクトの開閉は HTML の `details` / `summary` と CSS だけで作り、JS は使わない。先頭の1件だけを最初から開いておく。

### 3.2 コンポーネント設計（Atomic Design）

`atoms → molecules → organisms` の3階層で構成し、下位層は上位層の詳細を知らない一方向依存になっている。

| 階層      | コンポーネント     | 役割                                                                                       |
| --------- | ------------------ | ------------------------------------------------------------------------------------------ |
| atoms     | `Avatar`           | プロフィール画像（円形）                                                                   |
| atoms     | `Button`           | `variant: 'main' \| 'sub'` を `button--<variant>` のモディファイアで出し分けるリンクボタン |
| atoms     | `Icon`             | `data/icons.ts` のSVGパス定義を `stroke`/`fill` モードで描画                               |
| atoms     | `SectionLabel`     | ブログ系ページの見出しラベル                                                               |
| atoms     | `CategoryBadge`    | カテゴリ表示。リンク先と現在地表示（`current`）を受け取る                                  |
| atoms     | `SkillTag`         | 技術名のタグ（`li`）。`TagList` から使う                                                   |
| atoms     | `PhraseText`       | 単語の途中で改行されやすい語を、改行されない形で出力する                                   |
| molecules | `TagList`          | 技術名のタグの一覧。`/career` の使用技術で使う                                             |
| molecules | `TopicSection`     | 見出しと内容を左右に並べるセクションの枠                                                   |
| molecules | `PostCard`         | 記事カード（公開日+カテゴリ+タイトル+概要）                                                |
| molecules | `CategoryNav`      | 「すべて」+全カテゴリの切替ナビ                                                            |
| molecules | `WorkCard`         | 実績1件（成果+案件名+役割と人数+使用技術）                                                 |
| molecules | `SocialLink`       | SNSへのアイコンだけのリンク                                                                |
| molecules | `TimelineItem`     | 経歴1件（期間+会社+役割）                                                                  |
| molecules | `ProjectAccordion` | プロジェクト1件の開閉式カード（題名+要約+期間・役割・人数。開くとMarkdown本文+使用技術）   |
| organisms | `SiteHeader`       | 全ページ共通のヘッダー。`overlay` を渡すと、キービジュアルが見えなくなるまで隠す           |
| organisms | `Hero`             | 画面全体を覆うキービジュアル（名前・餅のイラスト・肩書き・下への矢印）                     |
| organisms | `Profile`          | プロフィール（画像・名前・役割・エンジニア歴・自由テキスト）                               |
| organisms | `Services`         | できることの一覧                                                                           |
| organisms | `Skills`           | 技術スタック。1件を1行で表示                                                               |
| organisms | `Career`           | 経歴の一覧                                                                                 |
| organisms | `Work`             | 主な実績の一覧                                                                             |
| organisms | `Blog`             | トップ用のおすすめ記事 + 一覧への導線                                                      |
| organisms | `PostList`         | ブログ系ページの記事カードのリスト。0件時は「記事はまだありません」を表示                  |
| organisms | `Connect`          | 全ページ共通の連絡先（稼働時間・相談ボタン・SNS）                                          |
| organisms | `SiteFooter`       | 全ページ共通のコピーライト表示                                                             |

Props型は各コンポーネントで `CollectionEntry<'xxx'>['data']` を参照しており、データ層のZodスキーマがそのままUI層の型として再利用されている（型定義の重複を避ける設計）。

### 3.3 データ層（Content Collections）

`src/content.config.ts` でコレクションを定義し、Zodスキーマでバリデーションしている。`blog` と `projects` 以外は YAML ファイルを `astro/loaders` の `file()` ローダーで読み込む。`projects` は Markdown ファイルを `glob()` ローダーで読み込み、本文を型を決めずに自由に書けるようにしている。

| コレクション    | ソース                                        | スキーマ概要                                                                                                                         | 利用箇所                                                    |
| --------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `profile`       | `data/profile.yaml`                           | name / role / position / since / bio / contact（availability・note・buttonLabel・buttonNote・email。noteとbuttonNoteは省略可） / seo | Hero, Profile, Connect, SiteHeader, SiteFooter, Layout(SEO) |
| `services`      | `data/services.yaml`                          | order / title / description                                                                                                          | Services                                                    |
| `skills`        | `data/skills.yaml`                            | order / items（技術名の配列。1件が1行）                                                                                              | Skills                                                      |
| `career`        | `data/career.yaml`                            | order / period / role（省略可） / org                                                                                                | Career, `/career`                                           |
| `projects`      | `content/projects/*.md`                       | career（`career` への reference） / order / title / summary / period・role・scale・stack（省略可）+ Markdown 本文。id はファイル名   | `/career`                                                   |
| `works`         | `data/works.yaml`                             | order / result（見出しにする成果） / name / role / stack / note（自由記述。省略可）                                                  | Work                                                        |
| `socialLinks`   | `data/social.yaml`                            | order / label / icon（`github`・`x`） / href                                                                                         | Connect                                                     |
| `blog`          | Notion データソース（`lib/notion/loader.ts`） | title / category / description / publishedAt / updatedAt。id は Slug                                                                 | ブログ系ページ, Blog                                        |
| `categories`    | `data/categories.yaml`                        | order / label。id は Notion の Category の選択肢名                                                                                   | ブログ系ページ, Blog                                        |
| `featuredPosts` | `data/featured-posts.yaml`                    | order。id は Notion の Slug                                                                                                          | Blog                                                        |

`projects` の `career` は `reference('career')` だが、Astro は存在しない id をログに出すだけでビルドを止めない。そのため `pages/_career/index.astro` で `career.yaml` にない経歴を参照するプロジェクトを検出し、ビルドを失敗させる。

プロジェクトの本文は `####` の見出しで「課題 / 自分の判断と行動 / 結果 / 担当フェーズ」に分ける。未記入の箇所は `<p class="project__todo">[〇〇を記入]</p>` と書くと点線枠で表示される。

おすすめ記事は `lib/blog.ts` の `getFeaturedPosts()` で取得し、題名とカテゴリは Notion の値を表示する。Notion 側で非公開にした記事は、ビルドを止めずに警告を出して飛ばす。

アイコンは `data/icons.ts` の `icons` オブジェクトで一元管理する。

#### 3.3.1 Notion ローダー

`lib/notion/loader.ts` は Content Layer のカスタムローダーである。ビルド時（`astro build` / `astro check` / `astro dev` の content sync）に次の処理を行う。

1. `Status = Published` のページだけを Notion データソースから取得する
2. プロパティを読み取り、必須項目（Title / Slug / Category / PublishedAt）の欠落と Slug の形式（英小文字・数字・ハイフン）・重複を検証する。違反があればビルドを失敗させる
3. 本文ブロックを `notion-to-md` で Markdown にし、Astro の `renderMarkdown`（Shiki でコードをハイライト）で HTML にする
4. Notion にアップロードされた画像は URL が約1時間で失効するため、`public/notion-images/` にダウンロードして `/notion-images/<hash>.<ext>` に置き換える。ファイル名は URL のパス部分（署名クエリを除く）のハッシュで、同じ画像の再ダウンロードを避ける
5. 非公開に戻された記事・削除された記事をストアから除く

`notion-to-md` の既定の変換では Notion の見た目を再現できないブロックは、カスタム変換で置き換える。

| ブロック                                                                       | 変換内容                                                                                                                                                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image`                                                                        | 上記 4 の画像保存                                                                                                                                                                                 |
| `code`                                                                         | Notion の言語名を Shiki が解釈できる名前に読み替える                                                                                                                                              |
| `bookmark`                                                                     | リンク先の OGP（タイトル・説明・画像）とファビコンを取得し、リンクカード（`figure.bookmark`）の HTML にする。取得に失敗してもビルドは止めず、URL だけのカードにする。画像はリンク先を直接参照する |
| `table`                                                                        | `div.table-scroll > table` の HTML にする。Notion の「見出しの行」は `thead` の `th`、「見出しの列」は各行 1 列目の `th` にする。セル内の書式・リンク・改行も HTML にする                         |
| `paragraph` / `bulleted_list_item` / `numbered_list_item` / `to_do` / `toggle` | ブロック内の改行を Markdown のハードブレーク（行末スペース 2 つ）にし、`<br>` として出力する。変換は既定処理に任せる                                                                              |

HTML の組み立てとリンク先の情報取得は `lib/notion/html.ts` にまとめている。

未編集の記事は `last_edited_time` の digest で本文の再取得を省く（ローカル開発時の API 呼び出し削減。CI では毎回全件取得する）。

| 環境変数                | 用途                                                                        |
| ----------------------- | --------------------------------------------------------------------------- |
| `NOTION_TOKEN`          | Notion インテグレーションのトークン                                         |
| `NOTION_DATA_SOURCE_ID` | 記事データソースの ID                                                       |
| `NOTION_REQUIRED`       | `true` のとき、上記が未設定ならビルドを失敗させる（デプロイ時のみ設定する） |

トークン未設定時は警告を出して記事 0 件で続行する。ローカルや PR の CI を Notion なしでも動かすためであり、本番だけは `NOTION_REQUIRED` で記事 0 件のサイトの公開を防ぐ。ローカルでは `repo/.env` を Node 標準の `process.loadEnvFile()` で読む。

カテゴリの存在チェックはローダーではなく `lib/blog.ts` の `getPosts()` で行う。ページは記事を必ず `getPosts()` 経由で取得し、`categories.yaml` に未定義のカテゴリを持つ記事があればビルドを失敗させる。

### 3.4 SEO

`src/lib/seo.ts` の `buildSeoMeta()` が、`profile` コレクションと呼び出し元の `SeoInput`（title/description/path/ogType省略可）からタイトル・description・canonical URL・OGP・JSON-LD（`schema.org/Person`）をまとめて生成し、`Layout.astro` の `<head>` に展開する。ページ固有のSEO上書きは `<Layout {...seoProps}>` で行う。

- `title` を渡すと `<title>` は `<title> | <name>` になる。省略時は `<name> | <role>`（トップページ）
- `ogType` の既定は `profile`。ブログ一覧・カテゴリ一覧は `website`、記事詳細は `article`
- 記事の Description が空のときは、サイト全体の description が使われる

### 3.5 スタイル

- SCSSを厳密BEM（`Block__Element--Modifier`。要素は`__`、モディファイアは`--`で連結）の命名（`.hero__inner` 等）でコンポーネント単位のpartialに分割し、`style.scss` で `@use` している。
- `_variables.scss` に配色・フォント・コンテナ幅・トランジションのデザイントークンを集約。
- `_mixins.scss` に共通化されたmixinを定義。`page-text`（本文の組版）・`focus-ring`・`card` は、トップ・`/career` と共通部分で使う。矢印アイコン付きの文字リンク（`arrow-link`）はブログ系ページで使う。
- 幅の共通化には `container`（最大1120px）、1列への切り替えには `single-column`（52rem以下）を使う。
- トップの表示の動きは `_motion.scss` にまとめる。`data-reveal` を付けた要素は、`top-motion.ts` が `<html>` に `has-motion` を付けたときだけ隠れる。スクリプトが動かない環境では、最初からすべて表示される。キービジュアルの動きはCSSだけで作る。「視差効果を減らす」設定では、移動と変形をせず濃さだけを変える。
- ヘッダーは `position: sticky` で、トップでは高さを取らずキービジュアルの直後に重ねる。見えなくなるまでは透明にし、キーボードでフォーカスしたときだけ途中でも見せる。
- `bio`・`note`・`buttonNote` には `.free-text` を付け、YAMLに書いた改行をそのまま表示する。
- `$color-primary` 系の色はトップ・`/career` と共通部分で、`$color-accent` 系の色は主にブログ系ページで使う。`/career` とブログ系ページのスマホ用の切り替えは `sp`（640px以下）を使う。
- コンポーネント側（`.astro`）にはstyleブロックを持たず、クラス名経由でグローバルSCSSと結合する設計（Astroのscoped styleは不使用）。
- ブログは `_blog.scss`（一覧・カード・カテゴリ）と `_post.scss`（記事本文）に分ける。記事本文は Notion から生成した HTML でクラスを付けられないため、`.post__body` 配下だけは要素セレクタで組版する。ただしローダーが HTML を組み立てるリンクカード（`.bookmark`）と表のスクロール枠（`.table-scroll`）はクラスで指定する。
- `/career` のプロジェクトの本文も Markdown から生成した HTML でクラスを付けられないため、`_career.scss` の `.project__content` 配下を要素セレクタで組版する。技術スタックとタグは `_skills.scss` に置く。

### 3.6 デプロイ

- `npm run deploy` = `astro build && wrangler deploy`。
- GitHub Actions（`.github/workflows/deploy.yml`）が次のいずれかをトリガに、Node 22.19.0でビルドし `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` を用いてデプロイする。
  - `main` ブランチへの push
  - 毎日 06:00 JST の定期実行（`schedule`）。Notion の記事更新は push を伴わないため
  - Actions 画面からの手動実行（`workflow_dispatch`）。記事をすぐ反映したいとき
- デプロイは `concurrency: deploy` で直列化し、古いビルドが後から上書きしないようにしている。
- デプロイ時は `NOTION_TOKEN` / `NOTION_DATA_SOURCE_ID` を Secrets から渡し、`NOTION_REQUIRED=true` とする。
- PR の CI（`ci.yml`）にも Notion の Secrets を渡し、実データでビルドを検証する。
- Cloudflare側は静的アセット配信のみ（Workers上でのAPI等は未使用）。

## 4. 既知の課題・未実装点

実装調査の過程で確認した、設計上の注意点。リファクタリング対象ではなくドキュメント化のみだが、今後の変更時に踏まえるべき事項として記載する。

1. **`/career` は未公開**: 各プロジェクトの「課題」「自分の判断と行動」「結果」に `[〇〇を記入]` の仮置きが残っている。記入が終わったら `pages/_career` を `pages/career` に戻し、`astro.config.mjs` の `careerPreview` を消して、トップからの導線を戻す。
2. **使われていないファイル**: `components/molecules/HeroMetaItem.astro` と `scripts/accordion.ts` は、どこからも読み込まれていない。
3. **非表示の `Blog`**: トップ用のおすすめ記事は前のデザインのままである。戻すときは `TopicSection` を使って作り直す。
