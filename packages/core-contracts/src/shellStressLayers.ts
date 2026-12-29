export type ShellStressSurface="envelope"|"top"|"mid"|"bottom";
export interface ShellStressLayer{
 tensor:Float32Array;principals:Float32Array;vonMises:Float32Array;tresca:Float32Array;safety:Float32Array;
}
export type ShellStressLayers=Record<Exclude<ShellStressSurface,"envelope">,ShellStressLayer>;
export function decodeShellStressLayer(raw:Float32Array):ShellStressLayer{
 if(raw.length%12)throw Error("Invalid shell layer payload");
 const n=raw.length/12,tensor=new Float32Array(n*6),principals=new Float32Array(n*3),vonMises=new Float32Array(n),tresca=new Float32Array(n),safety=new Float32Array(n);
 for(let i=0;i<n;i++){tensor.set(raw.subarray(i*12,i*12+6),i*6);principals.set(raw.subarray(i*12+6,i*12+9),i*3);vonMises[i]=raw[i*12+9];tresca[i]=raw[i*12+10];safety[i]=raw[i*12+11];}
 return {tensor,principals,vonMises,tresca,safety};
}
/** Consistent signed shell section linearization; no stress category assignment. */
export function shellSectionTensors(layers:ShellStressLayers,nodes:readonly number[],weights:readonly number[]){
 if(nodes.length!==3||weights.length!==3||Math.abs(weights.reduce((a,b)=>a+b,0)-1)>1e-6)throw Error("Invalid shell surface location.");
 const at=(l:ShellStressLayer)=>Array.from({length:6},(_,k)=>nodes.reduce((sum,n,i)=>sum+weights[i]*l.tensor[n*6+k],0));
 const top=at(layers.top),bottom=at(layers.bottom),membrane=top.map((v,i)=>(v+bottom[i])/2),bending=top.map((v,i)=>(v-bottom[i])/2);
 return {top,bottom,membrane,bending};
}
