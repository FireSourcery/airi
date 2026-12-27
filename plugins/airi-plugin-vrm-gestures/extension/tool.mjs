// The chat tool that casts an ability, and the note that tells the character when to cast.
const loose = name => String(name ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
const REFUSALS = ['already casting', 'abilities are off']

/** `run(code)` asks every window of AIRI, and resolves with what each answered. Returns { tool, prompt } for AIRI's tool kit. */
export function castTool({ abilities, note }, run) {
  const names = Object.keys(abilities)
  const tool = {
    id: 'cast_ability',
    title: 'Cast an ability',
    description: ['Plays one of your abilities on your body, for the user to see:', ...names.map(name => `- ${name}: ${abilities[name].shows}`)].join('\n'),
    inputSchema: { type: 'object', properties: { name: { type: 'string', enum: names, description: 'The ability to cast' } }, required: ['name'] },
    // A refused cast is an answer the model can act on, so it returns rather than throws.
    async execute(input) {
      // She may write a name loosely. It is matched the same way, and the folder's own name is what is cast.
      const asked = loose(input?.name), name = names.find(known => loose(known) === asked)
      if (name === undefined) return { cast: false, why: 'no such ability', abilities: names }
      const answers = await run(`window.__airiGestures?.cast(${JSON.stringify(name)})`).then(all => all.filter(answer => answer && typeof answer === 'object'), () => [])
      const took = answers.find(answer => answer.ok)
      if (took) return { cast: true, ability: name, seconds: took.seconds }
      // A window without her answers that it has no VRM. Any other reason comes from the window that does have her.
      return { cast: false, why: REFUSALS.find(why => answers.some(answer => answer.why === why)) ?? 'no VRM on the stage' }
    },
  }
  return { tool, prompt: note ? { id: 'abilities', prompt: { id: 'abilities', title: 'Your abilities', content: note } } : undefined }
}
