import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {compareNativeReference} from "../packages/core-contracts/src/referenceComparison.ts";
const args=new Map();
for(let i=2;i<process.argv.length;i+=2){
 const k=process.argv[i],v=process.argv[i+1];
 if(!["--reference","--candidate","--out","--tolerance","--candidate-sha","--reference-sha256"].includes(k)||v===undefined||args.has(k))throw Error("Invalid argument: "+k);
 args.set(k,v);
}
for(const k of ["--reference","--candidate","--out","--tolerance"])if(!args.has(k))throw Error("Missing "+k);
const bytes=readFileSync(args.get("--reference")),hash=createHash("sha256").update(bytes).digest("hex");
if(args.has("--reference-sha256")&&args.get("--reference-sha256")!==hash)throw Error("Reference checksum mismatch.");
const result=compareNativeReference(JSON.parse(bytes),JSON.parse(readFileSync(args.get("--candidate"))),{
 tolerancePct:Number(args.get("--tolerance")),referenceSha256:hash,expectedCandidateSha:args.get("--candidate-sha"),
});
writeFileSync(args.get("--out"),JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify({candidate:result.candidateSha,reference:hash,counts:result.counts,withinComparablePct:result.withinComparablePct,numericalCoveragePct:result.numericalCoveragePct,withinInventoryPct:result.withinInventoryPct,allInventoryWithinTolerance:result.allInventoryWithinTolerance,unexpected:result.unexpectedCandidateRows}));
