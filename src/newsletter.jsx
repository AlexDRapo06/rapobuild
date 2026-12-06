// NEWSLETTER — collegiate combine updates for coaches and players.
//
// The page lives at #newsletter (or #newsletter/coach, #newsletter/player to
// preselect a role, handy for links sent to coaches). Sign-ups are saved to the
// admin dashboard's Newsletter tab via POST /api/site/newsletter.

const COACH_PERKS_TEXT = "Coaches, we take care of your travel, stay, and food during all of these combines.";

const CoachPerks = ({ dark = false, className = "" }) => (
  <div
    className={`border-l-[3px] border-blood p-5 sm:p-6 ${dark ? "bg-white/[0.06]" : "bg-smoke"} ${className}`}
    role="note"
  >
    <div className="font-cond font-bold uppercase tracking-[0.18em] text-[12px]" style={{ color: "#D2122E" }}>
      For coaches
    </div>
    <p className={`mt-2 font-display leading-[1.05] ${dark ? "text-white" : "text-ink"}`} style={{ fontSize: "clamp(1.35rem, 2.4vw, 1.75rem)" }}>
      {COACH_PERKS_TEXT}
    </p>
  </div>
);

const RoleToggle = ({ value, onChange }) => (
  <fieldset className="flex flex-col gap-2">
    <legend className="font-cond font-bold uppercase tracking-[0.1em] text-[12px] text-ink mb-2">I am a *</legend>
    <div className="grid grid-cols-2 gap-3">
      {[
        { id: "coach", label: "COACH" },
        { id: "player", label: "PLAYER" },
      ].map((r) => {
        const active = value === r.id;
        return (
          <button
            key={r.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(r.id)}
            className={`flex items-center justify-center gap-2 border py-3.5 font-display text-[20px] tracking-wide transition-colors ${active ? "bg-ink border-ink text-white" : "bg-white border-ink text-ink hover:bg-smoke"}`}
          >
            {active && <IconCheck size={16} strokeWidth={3} />}
            {r.label}
          </button>
        );
      })}
    </div>
  </fieldset>
);

const NewsletterForm = ({ initialRole = "" }) => {
  const [form, setForm] = React.useState({ role: initialRole, name: "", email: "", phone: "", website: "" });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  React.useEffect(() => {
    if (initialRole) setForm((f) => ({ ...f, role: initialRole }));
  }, [initialRole]);

  const onSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!form.role) { setError("Please choose Coach or Player."); return; }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/site/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (data.success) setDone(true);
      else setError(data.error || "Something went wrong. Please try again.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    const first = form.name.trim().split(/\s+/)[0];
    return (
      <div className="flex flex-col gap-6" role="status">
        <div className="bg-ink text-white p-8 sm:p-10">
          <div className="w-12 h-12 flex items-center justify-center" style={{ background: "#D2122E" }}>
            <IconCheck size={24} className="text-white" strokeWidth={3} />
          </div>
          <h3 className="font-display mt-6 leading-none" style={{ fontSize: "clamp(2rem, 4vw, 2.75rem)" }}>
            YOU'RE SUBSCRIBED{first ? `, ${first.toUpperCase()}` : ""}.
          </h3>
          <p className="mt-3 text-[15px] leading-[1.55]" style={{ color: "rgba(255,255,255,0.75)" }}>
            You're on the list for collegiate combine info from all over the country.
          </p>
        </div>
        <CoachPerks />
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <RoleToggle value={form.role} onChange={(role) => { setForm({ ...form, role }); setError(""); }} />
      <Field id="nl-name" label="Full Name" required autoComplete="name" maxLength={120} value={form.name} onChange={set("name")} />
      <Field id="nl-email" type="email" label="Email" required autoComplete="email" maxLength={254} value={form.email} onChange={set("email")} />
      <Field id="nl-phone" type="tel" label="Phone" required autoComplete="tel" inputMode="tel" maxLength={32} value={form.phone} onChange={set("phone")} />
      {/* Honeypot: hidden from people, filled in by spam bots. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set("website")} style={{ position: "absolute", left: "-10000px", width: 1, height: 1, opacity: 0 }} />
      <button
        type="submit"
        disabled={loading}
        className="btn-arrow w-full justify-center font-display text-[22px] bg-blood text-white hover:bg-blood-dark py-5 mt-1"
        style={{ opacity: loading ? 0.6 : 1 }}
      >
        <span>{loading ? "SUBSCRIBING…" : "SUBSCRIBE"}</span>
        <IconArrowRight size={20} className="arrow" />
      </button>
      {error && <p role="alert" className="text-[14px] text-center" style={{ color: "#D2122E" }}>{error}</p>}
    </form>
  );
};

const NEWSLETTER_POINTS = [
  { icon: IconCalendar, title: "Combine dates", body: "Upcoming collegiate combines and when registration opens." },
  { icon: IconMapPin, title: "All over the country", body: "Combine info from coast to coast, not just Boston." },
  { icon: IconUsers, title: "Coaches & players", body: "One list for the college coaches who attend and the players who compete." },
];

const Newsletter = ({ sub }) => {
  const initialRole = sub === "coach" || sub === "player" ? sub : "";
  return (
    <main id="main">
      {/* HERO */}
      <section className="relative overflow-hidden bg-ink text-white px-5 lg:px-10 pt-20 pb-16 lg:pt-28 lg:pb-24">
        <div aria-hidden="true" className="absolute -top-40 -left-32 w-[460px] h-[460px] rounded-full" style={{ background: "rgba(210,18,46,0.28)", filter: "blur(120px)" }} />
        <div aria-hidden="true" className="absolute inset-0" style={{
          backgroundImage: "linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)",
          backgroundSize: "60px 60px",
          maskImage: "radial-gradient(ellipse at 30% 40%, #000 20%, transparent 75%)",
          WebkitMaskImage: "radial-gradient(ellipse at 30% 40%, #000 20%, transparent 75%)",
        }} />
        <div className="relative max-w-[1200px] mx-auto">
          <div className="font-cond font-bold uppercase tracking-[0.22em] text-[12px]" style={{ color: "#D2122E" }}>
            The Footy Up Newsletter
          </div>
          <h1 className="font-display mt-4" style={{ fontSize: "clamp(2.75rem, 7vw, 6rem)" }}>
            COLLEGIATE COMBINES.<br />NATIONWIDE.
          </h1>
          <p className="mt-6 text-[18px] leading-[1.55]" style={{ maxWidth: 640, color: "rgba(255,255,255,0.75)" }}>
            Subscribe to our newsletter to stay up to date on collegiate combines, with combine info from all over the country.
          </p>
        </div>
      </section>

      {/* SIGN-UP */}
      <section className="bg-white px-5 lg:px-10 py-16 lg:py-24">
        <div className="max-w-[1200px] mx-auto grid gap-12 lg:gap-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
          <div className="flex flex-col gap-10">
            <div>
              <div className="eyebrow mb-3">What you'll get</div>
              <ul className="flex flex-col">
                {NEWSLETTER_POINTS.map((p, i) => {
                  const Icon = p.icon;
                  return (
                    <li key={p.title} className={`flex gap-4 py-5 ${i < NEWSLETTER_POINTS.length - 1 ? "border-b border-ash" : ""}`}>
                      <span className="w-10 h-10 shrink-0 flex items-center justify-center bg-ink text-white">
                        <Icon size={18} />
                      </span>
                      <div>
                        <div className="font-display text-[24px] leading-none text-ink">{p.title.toUpperCase()}</div>
                        <p className="mt-1.5 text-[15px] text-fog leading-[1.5]">{p.body}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
            <CoachPerks />
          </div>

          <div className="border border-ink p-6 sm:p-10 bg-white" id="newsletter-form">
            <div className="eyebrow mb-2">Subscribe</div>
            <h2 className="font-display text-ink leading-none mb-8" style={{ fontSize: "clamp(2rem, 3.5vw, 2.75rem)" }}>
              GET ON THE LIST.
            </h2>
            <NewsletterForm initialRole={initialRole} />
          </div>
        </div>
      </section>
    </main>
  );
};

// A strip at the top of the footer on every other page, pointing to #newsletter.
const NewsletterBand = ({ setPage }) => (
  <section className="bg-smoke text-ink border-t border-ash px-5 lg:px-10 py-12 lg:py-14">
    <div className="max-w-[1200px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-6">
      <div>
        <div className="font-cond font-bold uppercase tracking-[0.2em] text-[12px]" style={{ color: "#D2122E" }}>Newsletter</div>
        <h2 className="font-display mt-2 leading-[0.95]" style={{ fontSize: "clamp(1.9rem, 4vw, 3rem)" }}>
          STAY UP TO DATE ON COLLEGIATE COMBINES.
        </h2>
        <p className="mt-2 text-[15px] text-fog">Combine info from all over the country, for coaches and players.</p>
      </div>
      <button
        type="button"
        onClick={() => setPage("newsletter")}
        className="btn-arrow shrink-0 justify-center font-display text-[20px] bg-blood text-white hover:bg-blood-dark px-7 py-4"
      >
        <span>SUBSCRIBE</span>
        <IconArrowRight size={18} className="arrow" />
      </button>
    </div>
  </section>
);

Object.assign(window, { Newsletter, NewsletterForm, NewsletterBand, CoachPerks });
