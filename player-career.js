const playerCareerView = document.getElementById("playerCareer");

function createPlayerCareer(playerCareerView, beta = null) {
  const storageKey = beta ? "fncs_player_career_beta_v1" : "fncs_player_career_v1";
  const modeLabel = beta ? "Career Beta" : "Player Career";
  const formats = [3, 2, 2, 2, 3, 2];
  const regions = ["NAE", "NAC", "NAW", "EU", "BR", "ASIA", "ME", "OCE"];
  const builds = {
    IGL: { igl: 75, mech: 65, clutch: 70 },
    Fragger: { igl: 64, mech: 76, clutch: 70 },
    Support: { igl: 70, mech: 68, clutch: 73 }
  };
  const prepOptions = beta?.preparation || {
    recovery: { label: "Recover (+22 energy, +1 form)", energy: 22, form: 1 },
    igl: { label: "Review rotations (+2 game sense, −12 energy)", energy: -12, stat: "igl" },
    mech: { label: "Grind mechanics (+2 mechanics, −12 energy)", energy: -12, stat: "mech" },
    clutch: { label: "Practice endgames (+2 clutch, −12 energy)", energy: -12, stat: "clutch" }
  };
  const plans = {
    placement: { label: "Play for placement", contest: 0.12, igl: 2, mech: -1 },
    balanced: { label: "Balanced", contest: 0.23, igl: 0, mech: 0 },
    aggression: { label: "Fight for eliminations", contest: 0.34, igl: -2, mech: 3 }
  };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const rating = stats => Math.round((stats.igl + stats.mech + stats.clutch) / 3);
  const signed = value => value > 0 ? `+${value}` : String(value);
  const chapterName = index => `Chapter ${index + 2}`;
  const teamLabel = size => size === 2 ? "Duos" : "Trios";
  const selectOptions = (entries, selected) => entries.map(([value, label]) =>
    `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`
  ).join("");

  let saveWarning = "";
  let career = load();

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (saved?.version === 1 && typeof saved.name === "string" &&
          Object.hasOwn(builds, saved.role) && regions.includes(saved.region) &&
          Number.isInteger(saved.chapter) && saved.chapter >= 0 && saved.chapter < ERAS.length &&
          [0, 1, 2].includes(saved.event) && saved.stats && Array.isArray(saved.history) &&
          Array.isArray(saved.partners) && Array.isArray(saved.offers) &&
          (!beta || saved.world?.profiles && Array.isArray(saved.world.teams))) return saved;
    } catch {
      saveWarning = "The saved player career could not be loaded.";
    }
    return null;
  }

  function persist() {
    try {
      if (career) localStorage.setItem(storageKey, JSON.stringify(career));
      else localStorage.removeItem(storageKey);
      saveWarning = "";
    } catch {
      saveWarning = "Browser storage is unavailable. This career is only saved for the current session.";
    }
  }

  function regionForChapter(home, chapter) {
    if (home === "NAE" && chapter >= 2) return "NAC";
    if (home === "NAC" && chapter < 2) return "NAE";
    if (home === "NAW" && (chapter === 3 || chapter === 2)) return "NAC";
    return home;
  }

  function currentPool() {
    if (beta) return beta.pool(career);
    const era = ERAS[career.chapter];
    return PLAYERS.filter(player => player.seasons[era]).map(player => ({
      id: player.id, name: player.name, era, ...player.seasons[era]
    }));
  }

  function shuffle(entries) {
    const copy = [...entries];
    for (let index = copy.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [copy[index], copy[other]] = [copy[other], copy[index]];
    }
    return copy;
  }

  function partnerOffers() {
    const local = regionForChapter(career.region, career.chapter);
    if (beta) return beta.offers(career, currentPool(), local, dropOptions(), formats[career.chapter] - 1);
    const ceiling = clamp(82 + Math.floor(career.reputation / 5), 82, 99);
    const pool = shuffle(currentPool());
    const retained = pool.filter(card => career.partners.includes(card.id));
    const eligible = pool.filter(card => card.overall <= ceiling && !career.partners.includes(card.id));
    const regional = eligible.filter(card => card.region === local);
    const imports = eligible.filter(card => card.region !== local);
    return [...retained, ...regional.slice(0, 6), ...imports.slice(0, 3)].map(card => card.id);
  }

  function currentEvent() {
    if (career.event === 0) return { title: "Open Qualifier", games: 4, cut: 18, level: 0 };
    if (career.event === 1) {
      return career.openQualified
        ? { title: "Regional Finals", games: 6, cut: 8, level: 1 }
        : { title: "Last Chance Qualifier", games: 6, cut: 4, level: 1 };
    }
    return career.globalQualified
      ? { title: "Global Championship", games: 8, level: 2 }
      : { title: "Challenger Cup", games: 6, level: 0, recovery: true };
  }

  function qualificationCut(event, fieldSize) {
    return Math.min(event.cut, Math.ceil(fieldSize * 0.6));
  }

  function dropOptions() {
    const eraDrops = POIS.filter(poi => poi.chapter === chapterName(career.chapter));
    const safeDrop = POIS.find(poi => poi.tier === "C" && !eraDrops.includes(poi));
    return [...eraDrops, safeDrop].filter(Boolean);
  }

  function simulate(event, partners, poi, plan) {
    const regional = regionForChapter(career.region, career.chapter);
    const remaining = shuffle(currentPool().filter(card => !career.partners.includes(card.id)));
    const entrants = event.level === 2 ? remaining : [
      ...remaining.filter(card => card.region === regional),
      ...remaining.filter(card => card.region !== regional)
    ];
    const size = formats[career.chapter];
    const field = beta ? beta.opponents(career, currentPool(), event, dropOptions()) : [];
    for (let index = 0; !beta && index + size <= entrants.length && field.length < 32; index += size) {
      const team = entrants.slice(index, index + size);
      const stats = calculateTeamStats(team);
      const target = event.recovery ? Math.max(54, rating(career.stats) - 3)
        : [67, 73, 82][event.level] + career.chapter * 0.45;
      const opponentStat = value => target + (value - 80) * 0.42;
      field.push({
        name: team.map(card => card.name).join(" / "),
        stats: { igl: opponentStat(stats.igl), mech: opponentStat(stats.mech), clutch: opponentStat(stats.clutch) },
        points: 0, wins: 0, elims: 0
      });
    }

    const chemistry = Math.min(3, career.teamEvents * 0.6 + career.returningPartners);
    const regionFit = partners.filter(card => card.region === regional).length * 0.6;
    const fit = beta ? new Set([career.role, ...partners.map(card => card.role)]).size - 1 : 0;
    const fitness = career.form * 0.55 + (career.energy - 70) * 0.14 + chemistry + regionFit + fit;
    const average = key => partners.reduce((total, card) => total + card.stats[key], 0) / partners.length;
    const playerTeam = {
      name: career.name, player: true, points: 0, wins: 0, elims: 0,
      stats: {
        igl: career.stats.igl * 0.7 + average("igling") * 0.3 + fitness + plan.igl,
        mech: career.stats.mech * 0.7 + average("mechanics") * 0.3 + fitness + plan.mech,
        clutch: career.stats.clutch * 0.7 + average("clutch") * 0.3 + fitness
      }
    };
    field.push(playerTeam);
    const dropRisk = { S: 0.20, A: 0.12, B: 0.05, C: 0 }[poi.tier];
    const games = [];

    for (let game = 0; game < event.games; game++) {
      const rival = beta && field.find(team => team.poi?.id === poi.id);
      const contested = Math.random() < dropRisk + plan.contest + (rival ? 0.17 : 0);
      const opponentMech = rival ? rival.stats.mech : 74;
      const wonSpawn = Math.random() < clamp(0.48 + (playerTeam.stats.mech - opponentMech) * 0.022, 0.12, 0.88);
      const lobby = field.map(team => {
        const spawn = team.player ? { contested, wonSpawn }
          : team === rival && contested ? { contested, wonSpawn: !wonSpawn } : null;
        const performance = computeMatchPerformance(team.stats, team.player ? poi : team.poi, spawn);
        return { team, ...performance, sortScore: scoreEntryForPlacement(performance) };
      }).sort((a, b) => b.sortScore - a.sortScore);

      lobby.forEach((entry, index) => {
        const { team, lostOffSpawn, extraPoiElims, bonusElim, perf } = entry;
        const result = buildMatchResultFromPlacement(team.stats, index + 1, lostOffSpawn, extraPoiElims, bonusElim, perf);
        team.points += result.points;
        team.wins += Number(result.isWin);
        team.elims += result.elims;
        if (team.player) games.push({
          placement: result.placement, elims: result.elims, points: result.points,
          drop: !contested ? "Uncontested" : wonSpawn ? "Won contest" : "Lost contest"
        });
      });
    }

    const standings = field.sort((a, b) => b.points - a.points || b.wins - a.wins || b.elims - a.elims);
    if (beta) beta.record(career, standings, event.title);
    return {
      rank: standings.indexOf(playerTeam) + 1,
      fieldSize: standings.length,
      points: playerTeam.points,
      wins: playerTeam.wins,
      elims: playerTeam.elims,
      games,
      leaders: standings.slice(0, 5).map(team => ({ name: team.name, points: team.points }))
    };
  }

  function playEvent(data) {
    if (!career || career.finished || career.pending) return;
    const pool = currentPool();
    const partnerIds = career.event === 0
      ? Array.from({ length: formats[career.chapter] - 1 }, (_, index) => data.get(`partner${index}`))
      : career.partners;
    const partners = partnerIds.map(id => pool.find(card => card.id === id));
    if (new Set(partnerIds).size !== partnerIds.length || partners.some(card => !card || !career.offers.includes(card.id))) {
      playerCareerView.querySelector("[role=alert]").textContent = "Choose a different player for each teammate slot.";
      return;
    }

    const event = currentEvent();
    const prep = prepOptions[data.get("prep")];
    const plan = plans[data.get("plan")];
    const poi = dropOptions().find(drop => drop.id === data.get("poi"));
    if (!prep || !plan || !poi) return;

    const startRating = rating(career.stats);
    const before = beta ? { ...career.stats, form: career.form, energy: career.energy } : null;
    const startRep = career.reputation;
    if (career.event === 0) {
      career.returningPartners = partnerIds.filter(id => career.partners.includes(id)).length;
      career.partners = partnerIds;
      if (beta) beta.sign(career, pool, formats[career.chapter], dropOptions());
    }
    if (beta) {
      beta.prepare(career, prep);
    } else {
      career.energy = clamp(career.energy + prep.energy, 0, 100);
      career.form = clamp(career.form + (prep.form || 0), -10, 10);
      if (prep.stat) career.stats[prep.stat] = clamp(career.stats[prep.stat] + 2, 45, 99);
    }

    const result = simulate(event, partners, poi, plan);
    const percentile = (result.rank - 1) / Math.max(1, result.fieldSize - 1);
    const change = percentile <= 0.15 ? 2 : percentile <= 0.4 ? 1
      : percentile >= 0.8 ? -2 : percentile >= 0.6 ? -1 : 0;
    let development;
    if (beta) {
      development = beta.review(career, result, event, prep, plan);
    } else {
      for (const key of Object.keys(career.stats)) {
        career.stats[key] = clamp(career.stats[key] + change, 45, 99);
      }
      career.form = clamp(career.form + change * 2, -10, 10);
      career.reputation = clamp(career.reputation + change * (event.level + 3), 0, 100);
    }
    career.energy = clamp(career.energy - (event.games + 3) + (career.event === 2 ? 16 : 0), 0, 100);
    career.teamEvents++;

    const qualified = event.cut ? result.rank <= qualificationCut(event, result.fieldSize) : null;
    if (career.event === 0) career.openQualified = qualified;
    if (career.event === 1) career.globalQualified = qualified;
    if (beta) {
      const after = { ...career.stats, form: career.form, energy: career.energy };
      result.development = {
        reason: development,
        changes: Object.fromEntries(Object.keys(before).map(key => [key, after[key] - before[key]]))
      };
    }
    career.history.push({
      ...result, title: event.title, chapter: career.chapter, event: career.event, qualified,
      overall: rating(career.stats), ratingChange: rating(career.stats) - startRating,
      repChange: career.reputation - startRep, partners: partners.map(card => card.name), drop: poi.name
    });
    career.pending = true;
    persist();
    render(true);
  }

  function advance() {
    if (!career.pending) return;
    career.pending = false;
    if (career.event < 2) {
      career.event++;
    } else if (career.chapter === ERAS.length - 1) {
      career.finished = true;
    } else {
      career.chapter++;
      career.event = 0;
      career.openQualified = false;
      career.globalQualified = false;
      career.teamEvents = 0;
      career.returningPartners = 0;
      career.energy = Math.max(70, career.energy);
      career.form = Math.trunc(career.form / 2);
      career.offers = partnerOffers();
    }
    persist();
    render(true);
  }

  function setup() {
    return `<div class="pc-hero"><div><h2 tabindex="-1">${modeLabel}</h2>
      <p>Guide one competitor from Chapter 2 through Chapter 7.</p></div></div>
      <form class="pc-box pc-form" id="pc-create">
        <h3>Create your player</h3>
        <div class="pc-fields">
          <label><strong>Player name</strong><input name="name" maxlength="24" required placeholder="Your tag"></label>
          <label><strong>Home region</strong><select name="region">${selectOptions(regions.map(region => [region, region]), "EU")}</select></label>
          <label><strong>Starting role</strong><select name="role">${selectOptions(Object.keys(builds).map(role => [role, role]), "Fragger")}</select></label>
        </div>
        <p>${beta ? "Train specific skills, build teammate relationships, and compete against rivals whose rosters and form change over time."
          : "Choose your teammates and manage practice, rest, and tournament risk. Strong finishes raise your rating and unlock better offers. Slumps can cost both."}</p>
        <div><button class="pc-action" type="submit">Start Chapter 2</button></div>
      </form>`;
  }

  function eventForm() {
    const event = currentEvent();
    const pool = currentPool();
    const partners = career.partners.map(id => pool.find(card => card.id === id)).filter(Boolean);
    const offers = career.offers.map(id => pool.find(card => card.id === id)).filter(Boolean);
    const local = regionForChapter(career.region, career.chapter);
    const selectors = Array.from({ length: formats[career.chapter] - 1 }, (_, index) => {
      const defaultOffer = offers[index]?.id;
      return `<label><strong>Teammate ${index + 1}</strong><select name="partner${index}" required>
        ${selectOptions(offers.map(card => [card.id,
          `${card.name} · ${card.overall} OVR · ${card.role}${card.region !== local ? ` · ${card.region}` : ""}${career.partners.includes(card.id) ? " · Returning" : ""}${beta ? ` · ${card.phase}` : ""}`
        ]), defaultOffer)}</select></label>`;
    }).join("");
    const size = formats[career.chapter];
    const fieldSize = 1 + Math.min(32, Math.floor((pool.length - size + 1) / size));
    const target = event.cut ? `Top ${qualificationCut(event, fieldSize)} advance` : "Chapter finale";
    return `<form class="pc-box pc-form" id="pc-event">
      <div><h3>${event.title}</h3><p>${teamLabel(formats[career.chapter])} · ${event.games} games · ${target}</p></div>
      ${career.event === 0
        ? `<div class="pc-fields">${selectors}</div><small>Your lineup stays together for the chapter. Returning players bring chemistry.</small>${beta ? '<p id="pc-fit" aria-live="polite"></p>' : ""}`
        : `<p>Lineup · ${partners.map(card => card.name).join(" / ")}</p>`}
      <div class="pc-fields">
        <label><strong>Preparation</strong><select name="prep">${selectOptions(Object.entries(prepOptions).map(([id, prep]) => [id, prep.label]), career.energy < 68 ? "recovery" : "mech")}</select></label>
        <label><strong>Drop spot</strong><select name="poi">${selectOptions(dropOptions().map(poi => [poi.id, `${poi.name} · ${poi.riskLabel}`]))}</select></label>
        <label><strong>Game plan</strong><select name="plan">${selectOptions(Object.entries(plans).map(([id, plan]) => [id, plan.label]), "balanced")}</select></label>
      </div>
      <div><button class="pc-action" type="submit">Play ${event.title}</button><div class="pc-status" role="alert"></div></div>
    </form>`;
  }

  function report() {
    const result = career.history.at(-1);
    const message = result.event === 0
      ? (result.qualified ? "Advanced to Regional Finals." : "Missed the cut. The Last Chance Qualifier is next.")
      : result.event === 1
        ? (result.qualified ? "Qualified for the Global Championship." : "Missed Globals. Finish the chapter in the Challenger Cup.")
        : (result.rank === 1 ? `You won the ${result.title}.` : "Your chapter result is recorded.");
    const next = result.event < 2 ? "Next tournament"
      : career.chapter < ERAS.length - 1 ? `Start ${chapterName(career.chapter + 1)}` : "View career summary";
    return `<div class="pc-box">
      <h3>${result.title} · #${result.rank} of ${result.fieldSize}</h3>
      <p>${message} ${result.points} points · ${result.wins} wins · ${result.elims} eliminations.</p>
      <p class="pc-sub">Rating ${signed(result.ratingChange)} · Reputation ${signed(result.repChange)}</p>
      ${result.development ? `<p class="pc-sub">${Object.entries(result.development.changes)
        .map(([key, value]) => `${beta.skills[key] || (key === "form" ? "Form" : "Energy")} ${signed(value)}`).join(" · ")}</p>
        <p>${result.development.reason}</p>` : ""}
      <div class="pc-table pc-sub"><table>
        <thead><tr><th scope="col">Game</th><th scope="col">Place</th><th scope="col">Elims</th><th scope="col">Pts</th><th scope="col">Drop</th></tr></thead>
        <tbody>${result.games.map((game, index) => `<tr><td>${index + 1}</td><td>#${game.placement}</td><td>${game.elims}</td><td>${game.points}</td><td>${game.drop}</td></tr>`).join("")}</tbody>
      </table></div>
      <details class="pc-sub"><summary>Top five teams</summary><ol class="pc-sub" style="padding-left: 22px" id="pc-leaders"></ol></details>
      <button class="pc-action pc-sub" type="button" id="pc-next">${next}</button>
    </div>`;
  }

  function history() {
    if (!career.history.length) return '<p>Results will appear after your first tournament.</p>';
    return ERAS.map((era, index) => {
      const events = career.history.filter(result => result.chapter === index);
      if (!events.length) return "";
      const finalRating = events.at(-1).overall;
      const initialRating = events[0].overall - events[0].ratingChange;
      const drift = finalRating - initialRating;
      return `<details${index === career.chapter ? " open" : ""}>
        <summary>${chapterName(index)} · ${finalRating} OVR <span class="${drift < 0 ? "pc-down" : drift > 0 ? "pc-up" : ""}">(${signed(drift)})</span></summary>
        ${events.map(result => `<p class="pc-record pc-sub"><strong>${result.title} · #${result.rank}/${result.fieldSize}</strong><br>
          ${result.points} points · ${result.overall} OVR · ${result.partners.join(" / ")}</p>`).join("")}
      </details>`;
    }).reverse().join("");
  }

  function betaOverview() {
    const { rivals, pastPartners, champions } = beta.snapshot(career, currentPool());
    const notices = career.event === 0 && !career.pending ? career.world.notices : [];
    return `<section class="pc-box pc-world">
      <h3>Rivals &amp; teammates</h3>
      ${notices.length ? `<p>${notices.join(" ")}</p>` : ""}
      <details open><summary>Rival rosters</summary>
        ${rivals.length ? rivals.map(rival => `<p class="pc-record pc-sub"><strong>${rival.name}</strong><br>
          ${rival.rank ? `Last finish #${rival.rank} · ` : ""}${rival.wins} event wins · ${rival.sharedChapters} chapter(s) together<br>
          ${rival.phases.join(" / ")} · Prefers ${rival.drop}
          ${rival.joined.length ? `<br>New this chapter: ${rival.joined.join(" / ")}` : ""}</p>`).join("") : "<p>Rival rosters form when you sign your lineup.</p>"}
      </details>
      ${pastPartners.length ? `<details><summary>Teammate history</summary>
        ${pastPartners.map(partner => `<p class="pc-record pc-sub"><strong>${partner.name}</strong> ·
          ${partner.card ? `${partner.card.phase} · ${partner.card.overall} OVR` : "Away from the circuit"}
          <br>Rapport ${partner.affinity}/15 · ${partner.sharedEvents} events together · Last finish #${partner.rank}</p>`).join("")}</details>` : ""}
      ${champions.length ? `<details><summary>Chapter finale winners</summary>
        ${champions.map(winner => `<p class="pc-record pc-sub">Chapter ${winner.chapter}${winner.title ? ` · ${winner.title}` : ""} · <strong>${winner.name}</strong></p>`).join("")}</details>` : ""}
    </section>`;
  }

  function dashboard() {
    const stats = [
      ["Overall", rating(career.stats)], ["Game sense", career.stats.igl], ["Mechanics", career.stats.mech],
      ["Clutch", career.stats.clutch], ["Form", signed(career.form)], ["Energy", `${career.energy}%`],
      ["Reputation", career.reputation]
    ];
    const globalEvents = career.history.filter(result => result.title === "Global Championship");
    const wins = career.history.filter(result => result.rank === 1).length;
    const peak = Math.max(rating(builds[career.role]), ...career.history.map(result => result.overall));
    return `<div class="pc-hero">
        <div><h2 id="pc-name" tabindex="-1"></h2><p>${modeLabel} · ${career.role} · ${regionForChapter(career.region, career.chapter)}</p></div>
        <button class="pc-secondary" type="button" id="pc-reset">New player career</button>
      </div>
      <div class="pc-timeline" aria-label="Career chapters">
        ${ERAS.map((era, index) => `<div class="pc-step"${index === career.chapter && !career.finished ? ' aria-current="step"' : ""}>
          <strong>${chapterName(index)}</strong><span>${era.match(/\((.+)\)/)[1]} · ${teamLabel(formats[index])}</span>
        </div>`).join("")}
      </div>
      <div class="pc-stats">${stats.map(([label, value]) => `<div class="pc-stat"><span>${label}</span><strong>${value}</strong></div>`).join("")}</div>
      <div class="pc-grid">
        ${career.finished ? `<div class="pc-box"><h3>Career complete</h3><p>Peak rating: ${peak} OVR · Tournament wins: ${wins} · Globals appearances: ${globalEvents.length} · Global titles: ${globalEvents.filter(result => result.rank === 1).length}.</p></div>`
          : career.pending ? report() : eventForm()}
        <section class="pc-box"><h3>Career timeline</h3>${history()}</section>
      </div>
      ${beta ? betaOverview() : ""}`;
  }

  function render(focus = false) {
    playerCareerView.innerHTML = `<div class="pc-shell">${career ? dashboard() : setup()}</div>`;
    if (saveWarning) {
      const status = document.createElement("p");
      status.className = "pc-status";
      status.setAttribute("role", "status");
      status.textContent = saveWarning;
      playerCareerView.append(status);
    }

    if (!career) {
      const form = playerCareerView.querySelector("#pc-create");
      form.addEventListener("submit", event => {
        event.preventDefault();
        const data = new FormData(form);
        const name = data.get("name").trim();
        const region = data.get("region");
        const role = data.get("role");
        if (!name || !regions.includes(region) || !Object.hasOwn(builds, role)) return;
        career = {
          version: 1, name, region, role, chapter: 0, event: 0,
          stats: { ...builds[role] }, form: 0, energy: 85, reputation: 15,
          partners: [], offers: [], teamEvents: 0, returningPartners: 0,
          history: [], openQualified: false, globalQualified: false, pending: false, finished: false
        };
        if (beta) career.world = beta.initialize();
        career.offers = partnerOffers();
        persist();
        render(true);
      });
    } else {
      playerCareerView.querySelector("#pc-name").textContent = career.name;
      playerCareerView.querySelector("#pc-reset").addEventListener("click", () => {
        if (!confirm("Replace this player career and its timeline?")) return;
        career = null;
        persist();
        render(true);
      });
      playerCareerView.querySelector("#pc-event")?.addEventListener("submit", event => {
        event.preventDefault();
        playEvent(new FormData(event.currentTarget));
      });
      playerCareerView.querySelector("#pc-next")?.addEventListener("click", advance);
      const fit = playerCareerView.querySelector("#pc-fit");
      if (fit) {
        const selectors = [...playerCareerView.querySelectorAll('select[name^="partner"]')];
        const updateFit = () => {
          const cards = currentPool();
          fit.textContent = selectors.map(select => {
            const card = cards.find(entry => entry.id === select.value);
            const detail = career.world.offerDetails?.[select.value];
            if (!card || !detail) return "";
            const affinity = career.world.profiles[card.id].affinity;
            return `${card.name}: ${detail.role}, prefers ${detail.drop}, rapport ${affinity}/15${affinity ? `, ${career.world.profiles[card.id].sharedEvents || 0} events together` : ""}`;
          }).filter(Boolean).join(" · ");
        };
        selectors.forEach(select => select.addEventListener("change", updateFit));
        updateFit();
      }
      const leaders = playerCareerView.querySelector("#pc-leaders");
      if (leaders) {
        for (const team of career.history.at(-1).leaders) {
          const row = document.createElement("li");
          row.textContent = `${team.name} · ${team.points} pts`;
          leaders.append(row);
        }
      }
    }

    if (focus) {
      const heading = playerCareerView.querySelector(".pc-grid h3") || playerCareerView.querySelector("h2");
      heading.tabIndex = -1;
      heading.focus();
    }
  }

  return render;
}

const playerCareerBetaView = document.getElementById("playerCareerBeta");
const renderPlayerCareer = createPlayerCareer(playerCareerView);
const renderPlayerCareerBeta = createPlayerCareer(playerCareerBetaView, careerBeta);
