/** Triangulate the retained carrier inside a closed trunnion. Ring azimuth
 * count scales with radius; the outside ring retains every weld vertex.
 * The integer angular merge connects adjacent rings without hanging nodes. */
export function triangulateConcentricSaddle(
  outerCount:number, radialCount:number,
  node:(fraction:number,radialFraction:number)=>number,
  triangle:(ids:number[])=>void,
):void{
  const count=(k:number)=>Math.max(8,Math.min(outerCount,8*Math.round(outerCount*k/(8*radialCount))));
  let inner=[node(0,0)];
  for(let k=1;k<=radialCount;k++){
    const n=count(k),outer=Array.from({length:n},(_,j)=>node(j/n,k/radialCount));
    if(k===1){
      for(let j=0;j<n;j++)triangle([inner[0],outer[j],outer[(j+1)%n]]);
    }else{
      const m=inner.length;
      let i=0,j=0;
      while(i<m||j<n){
        const a=inner[i%m],b=outer[j%n],ai=inner[(i+1)%m],bj=outer[(j+1)%n];
        // Compare azimuth fractions by integer cross multiplication, avoiding
        // floating-point equality tests at the seam and shared cardinal lines.
        const nextInner=(i+1)*n,nextOuter=(j+1)*m;
        if(nextInner===nextOuter){
          if((i+j+k)%2){triangle([a,b,ai]);triangle([ai,b,bj]);}
          else{triangle([a,b,bj]);triangle([a,bj,ai]);}
          i++;j++;
        }else if(nextInner<nextOuter){triangle([a,b,ai]);i++;}
        else{triangle([a,b,bj]);j++;}
      }
    }
    inner=outer;
  }
}
