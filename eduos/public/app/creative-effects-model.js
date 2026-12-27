// Original classroom pixel art; each workspace owns its four frames.
export const frameSize = 8, frameCount = 4;
export const palette = Object.freeze({Transparent:null, Gold:"#ffc857", Teal:"#239eaa", Violet:"#7f5ed2", White:"#ffffff"});
const integer = (v, limit) => Number.isInteger(v) && v >= 0 && v < limit;
const validFrame = frame => Array.isArray(frame) && frame.length === 64 &&
  Array.from(frame).every(color => typeof color === "string" && Object.hasOwn(palette,color));
export const validEffect = frames => Array.isArray(frames) && frames.length === frameCount &&
  Array.from(frames).every(validFrame);
export const ringColors = Object.freeze(["Gold","Teal","Violet"]);
export const ringSpreads = Object.freeze(["Tight","Wide"]);
export function createEffect(preset = "Blank", ink, spread) {
  if (!["Blank","Star bloom","Sparkle ring"].includes(preset)) return null;
  const frames = Array.from({length:frameCount}, () => Array(64).fill("Transparent"));
  if (preset === "Star bloom") {
    const stars = [[[3,3,"Gold"]],
      [[3,3,"White"],[3,2,"Gold"],[3,4,"Gold"],[2,3,"Gold"],[4,3,"Gold"]],
      [[3,3,"White"],[3,1,"Teal"],[3,2,"Gold"],[3,4,"Gold"],[3,5,"Teal"],[1,3,"Teal"],[2,3,"Gold"],[4,3,"Gold"],[5,3,"Teal"]],
      [[3,1,"Teal"],[3,5,"Teal"],[1,3,"Teal"],[5,3,"Teal"]]];
    stars.forEach((pixels,i) => pixels.forEach(([x,y,color]) => {frames[i][y*frameSize+x]=color;}));
  }
  if (preset === "Sparkle ring") {
    if (!ringColors.includes(ink) || !ringSpreads.includes(spread)) return null;
    // Mirror paired sparks across the half-pixel center. Tight holds the middle beat.
    const offsets = spread === "Wide" ? [0,1,2,3] : [0,1,1,2];
    offsets.forEach((offset,i) => {
      for (const edge of [3-offset,4+offset]) {
        for (const mid of [3,4]) {
          frames[i][edge*frameSize+mid] = ink;
          frames[i][mid*frameSize+edge] = ink;
        }
      }
    });
  }
  return frames;
}
export function editEffect(frames,frame,x,y,color) {
  if (!validEffect(frames) || !integer(frame,frameCount) || !integer(x,frameSize) || !integer(y,frameSize) ||
      typeof color !== "string" || !Object.hasOwn(palette,color)) return false;
  frames[frame][y*frameSize+x]=color; return true;
}
export function effectPlacement(frames,fps) {
  if (!validEffect(frames) || ![4,8,12].includes(fps)) return null;
  return {version:1,image:"EduOS-effects.png",width:32,height:8,origin:"top-left",frameRate:fps,
    frameWidth:8,frameHeight:8,frames:frames.map((_,i)=>({index:i,x:i*8,y:0,width:8,height:8,startFrame:i,endFrame:i+1}))};
}
export function effectStrip(frames) {
  if (!validEffect(frames)) return null;
  return Array.from({length:8},(_,y)=>frames.flatMap(frame=>frame.slice(y*8,(y+1)*8))).flat();
}
