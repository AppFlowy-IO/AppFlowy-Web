// Run from AppFlowy-Premium/frontend/appflowy_flutter; see the parity notes.
import 'dart:convert';
import 'dart:io';

import 'package:appflowy/plugins/document/application/document_data_pb_extension.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/video/video_block_component.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/video/video_block_models.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/video/video_player_cache.dart';
import 'package:appflowy/startup/startup.dart';
import 'package:appflowy/workspace/presentation/home/tab_activity_scope.dart';
import 'package:appflowy_backend/protobuf/flowy-document/protobuf.dart';
import 'package:appflowy_editor/appflowy_editor.dart';
import 'package:appflowy_ui/appflowy_ui.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:visibility_detector/visibility_detector.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final fixtures =
      jsonDecode(
            File(
              const String.fromEnvironment('VIDEO_FIXTURES'),
            ).readAsStringSync(),
          )
          as List;
  late Duration previousVisibilityInterval;

  setUpAll(() async {
    previousVisibilityInterval =
        VisibilityDetectorController.instance.updateInterval;
    VisibilityDetectorController.instance.updateInterval = Duration.zero;
    SharedPreferences.setMockInitialValues({});
    EasyLocalization.logger.enableLevels = [];
    await EasyLocalization.ensureInitialized();
  });
  tearDownAll(() {
    VisibilityDetectorController.instance.updateInterval =
        previousVisibilityInterval;
  });
  setUp(() async {
    await getIt.reset();
    getIt.registerLazySingleton<VideoPlayerCache>(() => VideoPlayerCache());
  });
  tearDown(() async => getIt.reset());

  for (final fixture in fixtures) {
    for (final dark in [false, true]) {
      testWidgets(
        'Web document data renders in Flutter: ${fixture['name']} dark=$dark',
        (tester) async {
          final raw = fixture['data'] as String;
          final expected = jsonDecode(raw) as Map<String, dynamic>;
          // Use the production Cloud block adapter, not Node.fromJson or a mock reader.
          final video = BlockPB(
            id: 'video',
            ty: 'video',
            data: raw,
          ).toNode(meta: MetaPB());
          final editorState = EditorState(
            document: Document(root: pageNode(children: [video])),
          )..editorStyle = const EditorStyle.desktop();

          await tester.pumpWidget(
            AppFlowyTheme(
              data: dark
                  ? AppFlowyDefaultTheme().dark()
                  : AppFlowyDefaultTheme().light(),
              child: MaterialApp(
                home: Scaffold(
                  body: Provider<EditorState>.value(
                    value: editorState,
                    // Exercise the real block layout without a native decoder/network session.
                    child: TabActivityScope(
                      isActive: false,
                      child: SizedBox(
                        width: 800,
                        child: VideoBlockComponent(node: video),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          final state = tester.state<VideoBlockComponentState>(
            find.byType(VideoBlockComponent),
          );
          expect(state.videoWidth, expected['width']);
          expect(state.videoHeight, expected['height']);
          expect(state.align.name, expected['align'] ?? 'center');
          expect(state.sizeFactor, expected['size_factor'] ?? 1.0);
          expect(state.caption, expected['caption']);
          expect(video.videoUrlType.name, expected['url_type']);
          expect(video.videoName, expected['name']);
          // Flutter saves the same numeric values/keys back to the shared document.
          expect(jsonDecode(video.toBlock().data), expected);
          await tester.pumpWidget(const SizedBox.shrink());
          editorState.dispose();
        },
      );
    }
  }
}
