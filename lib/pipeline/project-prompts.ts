export type ProjectScenePromptInput = {
  sceneNumber: number;
  sceneText: string;
  career: string;
  tone?: string;
  characterDescription?: string;
  durationSeconds?: 8 | 10;
};

const CHARACTER_REFERENCE_IDENTITY_LOCK = [
  "The supplied Character reference image is the single, authoritative identity source.",
  "Reproduce the original person's face and physical appearance exactly from that image: facial structure, face shape, eyes, nose, mouth, skin tone, hairline, hairstyle, age and body proportions.",
  "Do not replace, redesign, beautify, age, de-age, blend, swap or reinterpret the person; do not introduce a look-alike or a different person.",
  "Only the requested pose, expression, camera angle, lighting and scene action may change while the character identity remains identical to the original reference image.",
].join(" ");

export function buildProjectScenePrompts(input: ProjectScenePromptInput) {
  const subject = input.characterDescription?.trim()
    ? `${CHARACTER_REFERENCE_IDENTITY_LOCK} Keep the same main character identity and appearance: ${input.characterDescription.trim()}.`
    : `Use one visually consistent main character whose profession is ${input.career.trim() || "the selected career"}.`;
  const scene = input.sceneText.trim() || `Introduce the daily work of ${input.career.trim() || "the selected profession"}.`;
  const tone = input.tone?.trim() || "cinematic and realistic";
  const durationSeconds = input.durationSeconds === 10 ? 10 : 8;

  return {
    imagePrompt: [
      "Create a single cinematic storyboard still image in vertical 9:16 portrait composition.",
      subject,
      `Scene ${input.sceneNumber}: ${scene}`,
      `Visual tone: ${tone}.`,
      "Show a clear natural face, profession-appropriate clothing, coherent environment and camera composition.",
      "No text, logo, watermark, split screen or collage.",
    ].join(" "),
    videoPrompt: [
      `Animate the supplied start image into one continuous ${durationSeconds}-second vertical 9:16 video.`,
      subject,
      `Scene ${input.sceneNumber}: ${scene}`,
      `Motion and mood: ${tone}; natural body movement, camera movement and environmental motion while preserving identity and visual continuity.`,
      "The main character speaks one short, emotionally appropriate line in natural native Thai (th-TH), with authentic Thai pronunciation, rhythm and everyday phrasing; do not use English or another language.",
      "Make the spoken Thai clearly audible above the natural ambient audio, with precise lip movement synchronized to the Thai words.",
      "Include natural ambient audio appropriate to the place and action; no subtitles, captions, visible text, logo or watermark.",
    ].join(" "),
  };
}
