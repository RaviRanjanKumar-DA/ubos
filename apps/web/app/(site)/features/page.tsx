import { FEATURE_GROUPS } from '@/lib/site-content';

/** Every UBOS feature, grouped, each with an anchor the menus link to. */
export default function FeaturesPage() {
  return (
    <>
      <section className="s-page-head"><div className="s-wrap"><h1>Features that run your whole sales and business</h1><p>Everything below is part of UBOS today.</p>
        <nav className="s-jump">{FEATURE_GROUPS.map((g) => <a key={g.title} href={`#${g.features[0].id}`}>{g.title}</a>)}</nav></div></section>
      {FEATURE_GROUPS.map((g, gi) => (
        <section key={g.title} className={`s-sec${gi % 2 ? ' alt' : ''}`}>
          <div className="s-wrap">
            <h2 className="s-kicker">{g.title}</h2>
            <div className="s-flist">
              {g.features.map((f) => (
                <article key={f.id} id={f.id} className="s-fitem">
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <ul>{f.points.map((p) => <li key={p}>{p}</li>)}</ul>
                </article>
              ))}
            </div>
          </div>
        </section>
      ))}
    </>
  );
}
