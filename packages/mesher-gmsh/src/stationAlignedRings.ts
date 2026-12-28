/** Source-defined offsets from the midsurface saddle. Segment boundaries are
 * exact; equal subintervals avoid a vanishing last ring at a keyed station. */
export function stationAlignedRingOffsets(weldToe:number,padWidth:number,hostWall:number,padWall:number,h:number):number[]{
 const tp=hostWall+padWall,padEdge=weldToe+padWidth,end=padEdge+1.5*hostWall;
 if(![weldToe,padWidth,hostWall,padWall,h].every(Number.isFinite)||weldToe<=0||padWidth<=0||hostWall<=0||padWall<=0||h<=0)throw Error("Invalid source station ring geometry.");
 const keys=[0,weldToe,...[.4,1].map(f=>weldToe+f*tp).filter(x=>x<padEdge),padEdge,padEdge+.4*hostWall,padEdge+hostWall,end];
 const out=[0];for(let i=1;i<keys.length;i++){const a=keys[i-1],b=keys[i],count=Math.max(1,Math.ceil((b-a)/h-1e-10));for(let j=1;j<=count;j++)out.push(j===count?b:a+(b-a)*j/count);}
 return out;
}
/** Keep finite grading, but do not leave a tiny remainder interval. */
export function rebalanceLastInterval(fractions:number[]):number[]{
 const n=fractions.length;if(n<3)return fractions;
 const a=fractions[n-3],b=fractions[n-2],c=fractions[n-1];
 if(c-b<.5*(b-a))fractions[n-2]=(a+c)/2;return fractions;
}
