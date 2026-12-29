import type { FeaResultPayload, FeaStudySpec, Generic3dDocument, VolumeMeshPayload } from "@g3d/core-contracts";

function toStandardTet10Order(conn: Int32Array, offset: number, oneBased: boolean): number[] {
  const b = oneBased ? 1 : 0;
  return [
    conn[offset] + b, conn[offset + 1] + b, conn[offset + 2] + b, conn[offset + 3] + b,
    conn[offset + 4] + b, conn[offset + 5] + b, conn[offset + 6] + b, conn[offset + 7] + b,
    conn[offset + 9] + b, conn[offset + 8] + b,
  ];
}

import { createCalculixDeck, type ResolvedDeckInput } from "./ccxDeck";

export function exportCalculixInp(doc:Generic3dDocument,study:FeaStudySpec,mesh:VolumeMeshPayload,resolved?:ResolvedDeckInput):string {
  return createCalculixDeck(doc,study,mesh,resolved).text;
}

export function exportParaViewVtu(mesh: VolumeMeshPayload, result?: FeaResultPayload): string {
  const nodeCount = Math.floor(mesh.nodeCoordsF64.length / 3);
  const isShell = Boolean(mesh.shellMeta?.isShellMesh) || (mesh.elementConn.length === 0 && mesh.boundaryTriIndices.length > 0);
  const isTet10 = !isShell && mesh.elementType === "tet10";
  const stride = isShell ? 3 : isTet10 ? 10 : 4;
  const conn = isShell ? mesh.boundaryTriIndices : mesh.elementConn;
  const elemCount = Math.floor(conn.length / stride);
  const vtkType = isShell ? 5 : isTet10 ? 24 : 10;

  const pointsText = Array.from(mesh.nodeCoordsF64, (v) => v.toPrecision(8)).join(" ");
  const connParts: number[] = [];
  const offsets: number[] = [];
  const types: number[] = [];

  for (let e = 0; e < elemCount; e += 1) {
    const off = e * stride;
    if (isShell) connParts.push(conn[off], conn[off + 1], conn[off + 2]);
    else if (isTet10) connParts.push(...toStandardTet10Order(mesh.elementConn, off, false));
    else connParts.push(mesh.elementConn[off], mesh.elementConn[off + 1], mesh.elementConn[off + 2], mesh.elementConn[off + 3]);
    offsets.push((e + 1) * stride);
    types.push(vtkType);
  }

  const extraPointArrays = result
    ? [
        result.nodalStressTensorPaF32?.length===nodeCount*6 ? `        <DataArray type="Float32" Name="CauchyStress_Pa_xx_yy_zz_xy_yz_zx" NumberOfComponents="6" format="ascii">${Array.from(result.nodalStressTensorPaF32).join(" ")}</DataArray>` : "",
        result.nodalTrescaPaF32 ? `        <DataArray type="Float32" Name="Tresca_Pa" format="ascii">${Array.from(result.nodalTrescaPaF32).join(" ")}</DataArray>` : "",
        result.nodalStressErrorPaF32 ? `        <DataArray type="Float32" Name="StressError_Pa" format="ascii">${Array.from(result.nodalStressErrorPaF32).join(" ")}</DataArray>` : "",
        result.nodalPrincipalsPaF32 ? `        <DataArray type="Float32" Name="Principals_Pa" NumberOfComponents="3" format="ascii">${Array.from(result.nodalPrincipalsPaF32).join(" ")}</DataArray>` : "",
      ].filter(Boolean).join("\n")
    : "";

  const pointDataBlock = result
    ? `      <PointData Scalars="VonMises_Pa" Vectors="Displacement_m">
        <DataArray type="Float32" Name="VonMises_Pa" format="ascii">${Array.from(result.nodalVonMisesPaF32).join(" ")}</DataArray>
        <DataArray type="Float32" Name="SafetyFactor" format="ascii">${Array.from(result.nodalSafetyFactorF32).join(" ")}</DataArray>
        <DataArray type="Float32" Name="Displacement_m" NumberOfComponents="3" format="ascii">${Array.from(result.nodalDisplacementF32).join(" ")}</DataArray>
${extraPointArrays}
      </PointData>`
    : "";

  return `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian">
  <UnstructuredGrid>
    <Piece NumberOfPoints="${nodeCount}" NumberOfCells="${elemCount}">
${pointDataBlock}
      <Points>
        <DataArray type="Float64" NumberOfComponents="3" format="ascii">${pointsText}</DataArray>
      </Points>
      <Cells>
        <DataArray type="Int32" Name="connectivity" format="ascii">${connParts.join(" ")}</DataArray>
        <DataArray type="Int32" Name="offsets" format="ascii">${offsets.join(" ")}</DataArray>
        <DataArray type="UInt8" Name="types" format="ascii">${types.join(" ")}</DataArray>
      </Cells>
    </Piece>
  </UnstructuredGrid>
</VTKFile>
`;
}
