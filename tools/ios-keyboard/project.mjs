// One standalone UI testing bundle, no host app target or package dependencies.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export function project(dir, targetURL) {
  const root = dir + '/Probe.xcodeproj';
  mkdirSync(root + '/xcshareddata/xcschemes', { recursive: true });
  const swift = readFileSync(new URL('Keyboard.swift', import.meta.url), 'utf8');
  writeFileSync(dir + '/Keyboard.swift', swift.replace('__PROBE_TARGET__', targetURL));
  const id = n => String(n).padStart(24, 'A');
  writeFileSync(root + '/project.pbxproj', `// !$*UTF8*$!
{
 archiveVersion = 1;
 classes = {};
 objectVersion = 56;
 objects = {
  ${id(1)} = {isa = PBXProject; buildConfigurationList = ${id(2)};
    compatibilityVersion = "Xcode 14.0"; mainGroup = ${id(3)};
    projectDirPath = ""; projectRoot = ""; targets = (${id(4)},); };
  ${id(2)} = {isa = XCConfigurationList; buildConfigurations = (${id(5)},); defaultConfigurationName = Debug; };
  ${id(3)} = {isa = PBXGroup; children = (${id(6)},${id(7)},); sourceTree = "<group>"; };
  ${id(4)} = {isa = PBXNativeTarget; buildConfigurationList = ${id(8)};
    buildPhases = (${id(9)},${id(12)},); buildRules = (); dependencies = ();
    name = Probe; productName = Probe; productReference = ${id(7)};
    productType = "com.apple.product-type.bundle.ui-testing"; };
  ${id(5)} = {isa = XCBuildConfiguration; name = Debug; buildSettings = {
    SDKROOT = iphonesimulator; SUPPORTED_PLATFORMS = iphonesimulator;
    IPHONEOS_DEPLOYMENT_TARGET = 17.0; TARGETED_DEVICE_FAMILY = 1;
    SWIFT_VERSION = 5.0; CODE_SIGNING_ALLOWED = NO; }; };
  ${id(6)} = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = Keyboard.swift; sourceTree = "<group>"; };
  ${id(7)} = {isa = PBXFileReference; explicitFileType = wrapper.cfbundle; path = Probe.xctest; sourceTree = BUILT_PRODUCTS_DIR; };
  ${id(8)} = {isa = XCConfigurationList; buildConfigurations = (${id(10)},); defaultConfigurationName = Debug; };
  ${id(9)} = {isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (${id(11)},); runOnlyForDeploymentPostprocessing = 0; };
  ${id(10)} = {isa = XCBuildConfiguration; name = Debug; buildSettings = {
    PRODUCT_NAME = Probe; PRODUCT_BUNDLE_IDENTIFIER = local.pointliner.Probe;
    GENERATE_INFOPLIST_FILE = YES; }; };
  ${id(11)} = {isa = PBXBuildFile; fileRef = ${id(6)}; };
  ${id(12)} = {isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; };
 };
 rootObject = ${id(1)};
}`);
  const ref = `<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${id(4)}"
    BuildableName="Probe.xctest" BlueprintName="Probe" ReferencedContainer="container:Probe.xcodeproj"/>`;
  writeFileSync(root + '/xcshareddata/xcschemes/Probe.xcscheme', `<?xml version="1.0" encoding="UTF-8"?>
<Scheme version="1.7">
 <BuildAction parallelizeBuildables="NO" buildImplicitDependencies="YES">
  <BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="NO"
    buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">${ref}</BuildActionEntry></BuildActionEntries>
 </BuildAction>
 <TestAction buildConfiguration="Debug">
  <Testables><TestableReference skipped="NO" parallelizable="NO">${ref}</TestableReference></Testables>
 </TestAction>
</Scheme>`);
  return root;
}
