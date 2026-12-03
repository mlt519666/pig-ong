using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

public static class OngBuild
{
    const string ScenePath = "Assets/Arena.unity";

    [MenuItem("猪猪 ONG/打开 Unity 原型")]
    public static void OpenArena()
    {
        if (File.Exists(ScenePath))
        {
            EditorSceneManager.OpenScene(ScenePath);
            return;
        }
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene);
        new GameObject("Ong Arena", typeof(OngArena), typeof(OngWeChat));
        EditorSceneManager.SaveScene(scene, ScenePath);
    }

    [MenuItem("猪猪 ONG/构建 WebGL 原型")]
    public static void BuildWeb()
    {
        OpenArena();
        BuildPipeline.BuildPlayer(new[] { ScenePath }, "Builds/WebGL", BuildTarget.WebGL, BuildOptions.None);
    }
}
