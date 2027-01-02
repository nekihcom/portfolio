// トップの表示の動き。隠す指定はこのスクリプトが付けるため、動かない環境では最初からすべて表示される
const hero = document.querySelector<HTMLElement>('.hero');
const header = document.querySelector<HTMLElement>('.site-header--overlay');

if (hero && header && 'IntersectionObserver' in window) {
	const root = document.documentElement;
	// 見張る要素 → 画面に入ったときに、どの要素へどのクラスを付けるか
	const targets = new Map<Element, () => void>();

	// 先頭の要素が画面に入ったら、まとまりごとに順番に表示する
	const addGroup = (items: HTMLElement[]) => {
		if (items.length === 0) return;
		items.forEach((item, index) =>
			item.style.setProperty('--index', String(index)),
		);
		targets.set(items[0], () =>
			items.forEach((item) => item.classList.add('is-shown')),
		);
	};

	document.querySelectorAll<HTMLElement>('.topic').forEach((section) => {
		targets.set(section, () => section.classList.add('is-lined'));
		const items = [...section.querySelectorAll<HTMLElement>('[data-reveal]')];
		addGroup(items.filter((item) => !item.closest('[data-reveal-group]')));
		// 実績は1件ずつ表示する
		section.querySelectorAll('[data-reveal-group]').forEach((group) => {
			addGroup([...group.querySelectorAll<HTMLElement>('[data-reveal]')]);
		});
	});

	const observer = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				// メニューで飛び越えた部分は、戻ったときに待たせないよう表示済みにする
				if (!entry.isIntersecting && entry.boundingClientRect.top > 0) continue;
				targets.get(entry.target)?.();
				observer.unobserve(entry.target);
			}
		},
		{ rootMargin: '0px 0px -12% 0px' },
	);
	targets.forEach((_, target) => observer.observe(target));

	// 一番下まで来ても見張りの範囲に入らない要素が残るため、まとめて表示する
	window.addEventListener(
		'scroll',
		() => {
			if (window.innerHeight + window.scrollY >= root.scrollHeight - 4) {
				targets.forEach((show) => show());
			}
		},
		{ passive: true },
	);

	// キービジュアルが見えなくなったらヘッダーを出し、戻ったら隠す
	new IntersectionObserver(
		([entry]) => header.classList.toggle('is-hidden', entry.isIntersecting),
		{ rootMargin: '-1px 0px 0px 0px' },
	).observe(hero);
	header.classList.add('is-hidden');

	root.classList.add('has-motion');

	// 餅に触れたら膨らませる。落ちてくる動きが終わるまでは受け付けない
	const mochi = hero.querySelector<HTMLElement>('.hero__mochi');
	let landed = false;
	mochi?.addEventListener('animationend', (event) => {
		if (event.animationName === 'hero-land') landed = true;
		if (event.animationName === 'hero-puff') {
			mochi.classList.replace('is-puffing', 'is-resting');
		}
	});
	mochi?.addEventListener('pointerenter', () => {
		if (landed) mochi.classList.add('is-puffing');
	});
}
