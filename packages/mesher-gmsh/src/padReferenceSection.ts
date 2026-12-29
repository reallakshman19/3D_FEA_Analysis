/** Local homogeneous flat-strip section of a host wall with an external pad.
 * All moments are per unit width, about the *unreinforced host midsurface*.
 * This is a geometry receipt, not an eccentric shell stiffness implementation:
 * no shell constitutive matrix or computed solution is modified. */
export function externalPadSection(hostThicknessM:number,padThicknessM:number) {
  const t=hostThicknessM+padThicknessM,e=padThicknessM/2;
  const centroidSecondMoment=t**3/12,firstMoment=t*e;
  const hostReferenceSecondMoment=centroidSecondMoment+t*e*e;
  return {thicknessM:t,centroidOffsetM:e,firstMomentM2:firstMoment,
    centroidSecondMomentM3:centroidSecondMoment,hostReferenceSecondMomentM3:hostReferenceSecondMoment,
    referenceInertiaRatio:1+12*(e/t)**2};
}

export function externalPadSectionNote(hostThicknessM:number,padThicknessM:number) {
  const s=externalPadSection(hostThicknessM,padThicknessM);
  return `Homogeneous flat-strip section: external pad centroid is ${(s.centroidOffsetM*1000).toPrecision(4)} mm outside the bare host midsurface; host-reference second moment / centroid second moment = ${s.referenceInertiaRatio.toPrecision(5)}. A centred section omits the corresponding nonzero first moment (membrane–bending coupling). This geometry receipt is not a predicted stiffness or compliance ratio; verify eccentric pad and weld mechanics with the physical Tet10 model.`;
}
