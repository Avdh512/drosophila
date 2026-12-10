// flyfootball/src/viewer/commentary.js — rule-based captions.
// No ML, no TTS: a small event -> line table, with player/team names.

export class Commentator {
  constructor(teamNames = ['HOME', 'AWAY']) {
    this.teamNames = teamNames;
    this.lastKey = '';
    this.lastAt = 0;
  }

  setTeams(home, away) {
    this.teamNames = [String(home).toUpperCase(), String(away).toUpperCase()];
  }

  pretty(agent) {
    if (!agent) return 'a fly';
    if (typeof agent === 'object') {
      const t = agent.team === 0 ? 0 : 1;
      const idx = agent.index ?? 0;
      return `${this.teamNames[t]} ${idx} (${['keeper', 'defender', 'striker'][idx % 3]})`;
    }
    const s = String(agent);
    if (!s.includes('_')) return s;
    const [team, idx] = s.split('_');
    const name = team === 'home' ? this.teamNames[0] : this.teamNames[1];
    const roles = ['keeper', 'defender', 'striker', 'midfielder', 'forward'];
    const role = roles[(Number(idx) + (team === 'away' ? 2 : 0)) % roles.length];
    return `${name} ${idx} (${role})`;
  }

  feed(e) {
    if (!e) return null;
    const key = `${e.type}:${e.t}:${e.agent ?? ''}:${e.team ?? ''}`;
    if (key === this.lastKey) return null;
    this.lastKey = key;
    const who = this.pretty(e.agent);
    const team = e.team != null ? this.teamNames[e.team] : '';
    switch (e.type) {
      case 'goal':
        return { title: e.ownGoal ? 'OWN GOAL!' : 'GOAL!', text: e.ownGoal ? `${who} turns it into their own net. Brutal.` : `${who} finishes it. The Hive erupts.` };
      case 'shot':
        return { title: 'SHOT', text: `${who} lets fly at ${e.speed?.toFixed?.(1) ?? '??'} u/s.` };
      case 'save':
        return { title: 'SAVE!', text: `${who} throws a leg at it. Somehow it stays out.` };
      case 'header':
        return { title: 'AERIAL INTERCEPT', text: `${who} takes it out of the air.` };
      case 'kick':
        return null;
      case 'collision':
        return { title: 'SHOVE', text: `A ${e.speed?.toFixed?.(1) ?? ''} u/s collision. The little lab is rattling.` };
      case 'knockdown':
        return { title: 'KNOCKDOWN', text: `Both flies go down. Play continues.` };
      case 'corner':
        return { title: 'CORNER', text: `${team} swing it in from the flag.` };
      case 'throwin':
        return { title: 'THROW-IN', text: `${team} restart on the touchline.` };
      case 'goalkick':
        return { title: 'GOAL KICK', text: `${team} build from the back.` };
      case 'offside':
        return { title: 'OFFSIDE', text: `The flag is up. ${team} get the free kick.` };
      case 'takeoff':
        return { title: 'AIRBORNE', text: `${who} switches to flight.` };
      case 'land':
        return { title: 'TOUCHDOWN', text: `${who} lands and walks it.` };
      case 'halftime':
        return { title: 'HALF TIME', text: `Ends switch. ${e.score?.[0] ?? 0} – ${e.score?.[1] ?? 0}.` };
      case 'fulltime':
        return { title: 'FULL TIME', text: `Final: ${e.score?.[0] ?? 0} – ${e.score?.[1] ?? 0}.` };
      case 'kickoff':
        return { title: 'KICK-OFF', text: `${team} get the Hive League under way.` };
      case 'recover':
        return { title: 'BACK UP', text: `${who} is back on their feet.` };
      case 'exhausted':
        return { title: 'GASSED', text: `${who} has emptied the tank and is coming down.` };
      default:
        return null;
    }
  }
}
