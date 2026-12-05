const careerBeta = (() => {
  const skills = { igl: "Game sense", mech: "Mechanics", clutch: "Clutch" };
  const cardKeys = { igl: "igling", mech: "mechanics", clutch: "clutch" };
  const people = new Map(PLAYERS.map(player => [player.id, player]));
  const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
  const overall = stats => Math.round((stats.igling + stats.mechanics + stats.clutch) / 3);
  const pick = entries => entries[Math.floor(Math.random() * entries.length)];
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const preparation = {
    recovery: { label: "Recover (+22 energy, steady form)", energy: 22 },
    igl: { label: "Review rotations (game sense, −12 energy)", energy: -12, stat: "igl" },
    mech: { label: "Grind mechanics (mechanics, −12 energy)", energy: -12, stat: "mech" },
    clutch: { label: "Practice endgames (clutch, −12 energy)", energy: -12, stat: "clutch" }
  };

  function initialize() {
    const profiles = Object.fromEntries(PLAYERS.map(player => {
      const cards = ERAS.flatMap((era, chapter) => player.seasons[era] ? [{ chapter, ...player.seasons[era] }] : []);
      const first = cards[0].chapter;
      const last = cards.at(-1).chapter;
      const best = cards.reduce((a, b) => a.overall >= b.overall ? a : b);
      const outlier = best.overall >= 95 && last - first >= 3 && Math.random() < 0.24;
      const prime = clamp(best.chapter + pick([-1, 0, 0, 1]), first, Math.min(last + 1, ERAS.length - 1));
      return [player.id, {
        first, last, prime, outlier, decline: 2.4 + Math.random() * 2.1,
        volatility: Math.random() * 2 - 1, scouting: 0, form: 0, affinity: 0, sharedEvents: 0,
        favoriteTier: pick(["S", "A", "A", "B", "C"]), history: []
      }];
    }));
    return { profiles, teams: [], nextTeam: 1, notices: [], results: [] };
  }

  function pool(career) {
    const chapter = career.chapter;
    const world = career.world;
    return PLAYERS.flatMap(player => {
      const profile = world.profiles[player.id];
      if (chapter < profile.first || chapter > profile.last + 1) return [];
      const era = ERAS[chapter];
      const source = player.seasons[era] || Object.entries(player.seasons)
        .filter(([name]) => ERAS.indexOf(name) < chapter).at(-1)[1];
      const development = chapter - profile.prime;
      const downturn = Math.max(0, development - (profile.outlier ? 2 : 0));
      const emergence = Math.max(0, -development);
      const shift = profile.scouting + profile.volatility * 2 - emergence * 2 - downturn * profile.decline;
      const experience = Math.min(3, development > 0 ? chapter - profile.first : 0);
      const stats = {
        igling: clamp(Math.round(source.stats.igling + shift * 0.75 + experience), 45, 99),
        mechanics: clamp(Math.round(source.stats.mechanics + shift - downturn * 1.6), 45, 99),
        clutch: clamp(Math.round(source.stats.clutch + shift), 45, 99)
      };
      const phase = development < 0 ? "Rising" : downturn ? "Veteran" : "Prime";
      return [{ id: player.id, name: player.name, era, region: source.region, role: source.role,
        overall: overall(stats), stats, phase }];
    });
  }

  function offers(career, cards, region, drops, slots) {
    const { profiles } = career.world;
    const previous = new Set(career.partners);
    const notices = [];
    const eligible = cards.filter(card => {
      if (!previous.has(card.id)) return true;
      if (profiles[card.id].affinity >= 5 || card.overall <= 78 + career.reputation / 3) {
        notices.push(`${card.name} is open to staying with you.`);
        return true;
      }
      notices.push(`${card.name} is looking for a stronger roster this chapter.`);
      return false;
    });
    for (const id of previous) {
      if (!cards.some(card => card.id === id)) notices.push(`${people.get(id).name} has stepped away from this circuit.`);
    }
    const score = card => {
      const profile = profiles[card.id];
      return (card.role === career.role ? 0 : 5) + (card.region === region ? 6 : 0) +
        profile.affinity + card.overall * 0.3 + (previous.has(card.id) ? 8 : 0);
    };
    const sorted = eligible.sort((a, b) => score(b) - score(a));
    const affordable = sorted.filter(card => card.overall <= 83 + career.reputation / 4 || previous.has(card.id));
    const selected = affordable.slice(0, 8);
    for (const card of sorted) {
      if (selected.length >= Math.max(slots, 5)) break;
      if (!selected.includes(card)) selected.push(card);
    }
    for (const card of selected) {
      if (!previous.has(card.id) && profiles[card.id].affinity > 0) notices.push(`${card.name} is offering a reunion.`);
    }
    career.world.notices = notices;
    career.world.offerDetails = Object.fromEntries(selected.map(card => [card.id, {
      role: card.role === career.role ? "Same role" : "Complementary role",
      drop: dropFor(profiles[card.id], drops).name
    }]));
    return selected.map(card => card.id);
  }

  function dropFor(profile, drops) {
    return drops.find(drop => drop.tier === profile.favoriteTier) || drops[0];
  }

  function sign(career, cards, size, drops) {
    const world = career.world;
    const available = new Map(cards.filter(card => !career.partners.includes(card.id)).map(card => [card.id, card]));
    const teams = [];
    for (const previous of world.teams) {
      if (available.size < size || teams.length >= 32) break;
      const members = previous.members.filter(id => available.has(id));
      const recent = previous.history.at(-1);
      const cohesion = (recent?.rank || 10) <= 8 ? 0.89 : 0.63;
      if (members.length < 2 || Math.random() > cohesion) continue;
      const retained = members.slice(0, size);
      const first = available.get(retained[0]);
      const replacements = [...available.values()].filter(card => !retained.includes(card.id))
        .sort((a, b) => Number(b.region === first.region) - Number(a.region === first.region));
      const roster = [...retained, ...replacements.slice(0, size - retained.length).map(card => card.id)];
      roster.forEach(id => available.delete(id));
      teams.push({
        ...previous, members: roster, continuity: previous.continuity + 1,
        joined: roster.filter(id => !previous.members.includes(id))
      });
    }
    const freeAgents = [...available.values()].map(card => ({ card, order: Math.random() }))
      .sort((a, b) => a.card.region.localeCompare(b.card.region) || a.order - b.order)
      .map(entry => entry.card);
    for (let index = 0; index + size <= freeAgents.length && teams.length < 32; index += size) {
      const members = freeAgents.slice(index, index + size).map(card => card.id);
      teams.push({ id: world.nextTeam++, members, continuity: 0, history: [] });
    }
    world.teams = teams;
    for (const team of teams) {
      team.drop = dropFor(world.profiles[team.members[0]], drops).id;
    }
  }

  function streak(history, chapter) {
    let count = 0;
    for (let prior = chapter - 1; prior >= 0; prior--) {
      if (!history.some(result => result.chapter === prior && result.rank === 1)) break;
      count++;
    }
    return count;
  }

  function opponents(career, cards, event, drops) {
    const world = career.world;
    const byId = new Map(cards.map(card => [card.id, card]));
    return world.teams.map(team => {
      const roster = team.members.map(id => byId.get(id));
      const base = calculateTeamStats(roster);
      const profiles = team.members.map(id => world.profiles[id]);
      const titlePressure = Math.max(streak(team.history, career.chapter),
        ...profiles.filter(profile => !profile.outlier).map(profile => streak(profile.history, career.chapter)));
      // Rivals learn to counter repeated winners, including players who move to a new team.
      const outlierLineup = profiles.some(profile => profile.outlier) &&
        profiles.every(profile => profile.outlier || streak(profile.history, career.chapter) < 3);
      const adaptation = titlePressure < 2 ? 0
        : outlierLineup ? titlePressure - 1 : 2 + (titlePressure - 2) ** 2 * 1.7;
      const form = mean(profiles.map(profile => profile.form)) * 0.45;
      const target = event.recovery ? Math.max(54, Math.round(mean(Object.values(career.stats))) - 3)
        : [67, 73, 82][event.level] + career.chapter * 0.45;
      const stat = value => target + (value - 80) * 0.52 + Math.min(3, team.continuity) * 0.3 + form - adaptation;
      return {
        id: team.id,
        name: roster.map(card => card.name).join(" / "),
        poi: drops.find(drop => drop.id === team.drop),
        stats: { igl: stat(base.igl), mech: stat(base.mech), clutch: stat(base.clutch) },
        points: 0, wins: 0, elims: 0
      };
    });
  }

  function prepare(career, prep) {
    career.energy = clamp(career.energy + prep.energy, 0, 100);
    if (prep.stat) {
      const gain = career.energy >= 45 && career.stats[prep.stat] < 88 ? 2 : 1;
      career.stats[prep.stat] = clamp(career.stats[prep.stat] + gain, 45, 99);
    } else {
      career.form = clamp(career.form < 0 ? career.form + 2 : career.form - 1, -10, 10);
    }
  }

  function review(career, result, event, prep, plan) {
    const percentile = (result.rank - 1) / Math.max(1, result.fieldSize - 1);
    const change = percentile <= 0.15 ? 2 : percentile <= 0.4 ? 1
      : percentile >= 0.8 ? -2 : percentile >= 0.6 ? -1 : 0;
    career.form = clamp(Math.round(career.form * 0.65) + change * 2, -10, 10);
    career.reputation = clamp(career.reputation + change * (event.level + 3), 0, 100);
    const lostDrops = result.games.filter(game => game.drop === "Lost contest").length;
    const endgames = result.games.filter(game => game.placement <= 5).length;
    const stress = Math.max(0, 35 - career.energy);
    let reason = "Event result affected form and reputation.";
    if (stress && lostDrops >= 2) {
      career.stats.mech = Math.max(45, career.stats.mech - 1);
      reason = "Fatigue and repeated lost drops cost one mechanics point.";
    } else if (career.event === 2 && career.chapter >= 3 && prep.stat !== "mech" && career.stats.mech >= 74) {
      career.stats.mech--;
      if (plan.igl > 0) career.stats.igl = Math.min(99, career.stats.igl + 1);
      reason = plan.igl > 0 ? "Late-career adaptation traded one mechanics point for game sense."
        : "Late-career wear cost one mechanics point. Focused mechanics practice can offset it.";
    } else if (endgames >= Math.ceil(event.games * 0.66) && career.stats.clutch < 99) {
      career.stats.clutch++;
      reason = "Repeated top-five endgames developed clutch.";
    } else if (prep.stat) {
      reason = `${skills[prep.stat]} improved through focused preparation.`;
    }
    return reason;
  }

  function record(career, standings, eventName) {
    const world = career.world;
    const playerTeam = standings.find(team => team.player);
    const rank = standings.indexOf(playerTeam) + 1;
    const { chapter, event } = career;
    for (const id of career.partners) {
      const profile = world.profiles[id];
      profile.affinity = clamp(profile.affinity + (rank <= 8 ? 3 : 1), 0, 15);
      profile.sharedEvents = (profile.sharedEvents || 0) + 1;
      profile.history.push({ chapter, event, rank });
    }
    for (const team of world.teams) {
      const position = standings.findIndex(entry => entry.id === team.id) + 1;
      const result = { chapter, event, rank: position };
      team.history.push(result);
      for (const id of team.members) {
        const profile = world.profiles[id];
        profile.history.push(result);
        profile.form = clamp(Math.round(profile.form * 0.65) + (position <= 5 ? 2 : position > standings.length * 0.7 ? -2 : 0), -6, 6);
        if (event === 2) {
          const progress = chapter < profile.prime ? 1 : chapter > profile.prime && !profile.outlier ? -1 : 0;
          profile.scouting = clamp(profile.scouting + progress, -6, 4);
        }
      }
    }
    const winner = standings[0];
    world.results.push({
      chapter, event, title: eventName, winner: winner.player ? null : winner.id,
      lineup: winner.player ? [] : [...world.teams.find(team => team.id === winner.id).members]
    });
  }

  function snapshot(career, cards) {
    const { profiles, teams, results } = career.world;
    const rivals = [...teams].sort((a, b) => (a.history.at(-1)?.rank ?? 99) - (b.history.at(-1)?.rank ?? 99)).slice(0, 5);
    const ratings = new Map(cards.map(card => [card.id, card]));
    const pastPartners = Object.entries(profiles).filter(([, profile]) => profile.affinity > 0)
      .sort((a, b) => b[1].affinity - a[1].affinity).slice(0, 8);
    return {
      rivals: rivals.map(team => ({
        name: team.members.map(id => people.get(id).name).join(" / "),
        drop: POIS.find(poi => poi.id === team.drop)?.name,
        rank: team.history.at(-1)?.rank, sharedChapters: team.continuity + 1,
        wins: team.history.filter(result => result.rank === 1).length,
        joined: (team.joined || []).map(id => people.get(id).name),
        phases: team.members.map(id => ratings.get(id)).filter(Boolean)
          .map(card => `${card.phase} ${card.overall} OVR`)
      })),
      pastPartners: pastPartners.map(([id, profile]) => ({
        name: people.get(id).name, card: ratings.get(id),
        rank: profile.history.at(-1)?.rank, affinity: profile.affinity, sharedEvents: profile.sharedEvents || 0
      })),
      champions: results.filter(result => result.event === 2).map(result => ({
        chapter: result.chapter + 2, title: result.title,
        name: result.winner === null ? "Your team" : result.lineup.map(id => people.get(id).name).join(" / ")
      }))
    };
  }

  return { initialize, pool, offers, sign, opponents, prepare, review, record, snapshot, preparation, skills };
})();
